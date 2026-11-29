package postgres

import (
	"errors"
	"testing"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgrestest"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

func openMigratedTestDB(t *testing.T) *DB {
	t.Helper()
	dsn := postgrestest.CreateTestDSN(t)
	if err := MigrateUp(dsn); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	db, err := InitDB(dsn)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func TestChatDBOperations(t *testing.T) {
	t.Run("TS単調増加・未読管理・検索・ユーザー別・bot別DM分離が動作すること", func(t *testing.T) {
		db := openMigratedTestDB(t)

		users := []domain.User{
			{ID: "U01ALICE", Name: "alice", DisplayName: "Alice", PassphraseHash: "$2a$04$dummy"},
			{ID: "U02BOB", Name: "bob", DisplayName: "Bob", PassphraseHash: "$2a$04$dummy"},
		}
		botNuage := domain.BotIdentity{AppID: "A01NUAGE", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot", DisplayName: "nuage-bot"}
		botEcho := domain.BotIdentity{AppID: "A02ECHOBOT", UserID: "U02ECHOBOT", BotID: "B02ECHOBOT", Name: "echo-bot", DisplayName: "Echo Bot"}
		bots := []domain.BotIdentity{botNuage, botEcho}

		if err := db.EnsureUserChannels(users, bots); err != nil {
			t.Fatalf("EnsureUserChannels failed: %v", err)
		}

		// DM にメッセージを投稿
		dmAlice := domain.DMChannelID("U01ALICE", botNuage.UserID)
		dmAliceEcho := domain.DMChannelID("U01ALICE", botEcho.UserID)
		dmBob := domain.DMChannelID("U02BOB", botNuage.UserID)
		m1, err := db.CreateMessage(domain.CreateMessageParams{
			ChannelID: dmAlice,
			UserID:    botNuage.UserID,
			BotID:     botNuage.BotID,
			Username:  botNuage.Name,
			Text:      "Secret for Alice 100% _check_ \\ok",
		})
		if err != nil {
			t.Fatalf("CreateMessage failed: %v", err)
		}
		m2, err := db.CreateMessage(domain.CreateMessageParams{
			ChannelID: dmBob,
			UserID:    botNuage.UserID,
			BotID:     botNuage.BotID,
			Username:  botNuage.Name,
			Text:      "secret for bob 100% _check_",
		})
		if err != nil {
			t.Fatalf("CreateMessage 2 failed: %v", err)
		}
		if m1.TS >= m2.TS {
			t.Fatalf("expected strictly increasing ts: %s >= %s", m1.TS, m2.TS)
		}

		// Alice には Bob の DM が見えず、両 bot の DM が見え、検索にも Alice の DM だけ引っかかること
		aliceChannels, err := db.ListChannelsForUser("U01ALICE")
		if err != nil {
			t.Fatalf("ListChannelsForUser failed: %v", err)
		}
		seenAliceEcho := false
		for _, ch := range aliceChannels {
			if ch.ID == dmBob {
				t.Fatalf("Alice should not see Bob's DM channel")
			}
			if ch.ID == dmAlice {
				if ch.UnreadCount != 1 || ch.DMBotUserID != botNuage.UserID {
					t.Fatalf("unexpected Alice nuage DM: %+v", ch)
				}
			}
			if ch.ID == dmAliceEcho {
				seenAliceEcho = true
				if ch.DMBotUserID != botEcho.UserID {
					t.Fatalf("unexpected Alice echo DM bot user id: %+v", ch)
				}
			}
		}
		if !seenAliceEcho {
			t.Fatalf("expected Alice echo DM channel %s", dmAliceEcho)
		}

		// 大文字小文字を区別せず、特殊文字 % _ \ をリテラル一致で検索できること
		for _, q := range []string{"secret", "100%", "_check_", `\ok`} {
			res, err := db.SearchMessages(q, "", "U01ALICE", 20)
			if err != nil {
				t.Fatalf("SearchMessages(%q) failed: %v", q, err)
			}
			if len(res) != 1 || res[0].ChannelID != dmAlice || res[0].DMBotUserID != botNuage.UserID {
				t.Fatalf("SearchMessages(%q): expected only Alice's DM, got %+v", q, res)
			}
		}

		// 既読更新で未読 0 になること
		if err := db.MarkChannelRead("U01ALICE", dmAlice, m1.TS); err != nil {
			t.Fatalf("MarkChannelRead failed: %v", err)
		}
		aliceChannels, _ = db.ListChannelsForUser("U01ALICE")
		for _, ch := range aliceChannels {
			if ch.ID == dmAlice && ch.UnreadCount != 0 {
				t.Fatalf("expected 0 unread after MarkChannelRead, got %d", ch.UnreadCount)
			}
		}
	})

	t.Run("bot 0 件時は DM チャンネルを作成しないこと", func(t *testing.T) {
		db := openMigratedTestDB(t)

		users := []domain.User{{ID: "U01ALICE", Name: "alice", DisplayName: "Alice"}}
		if err := db.EnsureUserChannels(users, nil); err != nil {
			t.Fatalf("EnsureUserChannels(nil) failed: %v", err)
		}
		chs, err := db.ListChannelsForUser("U01ALICE")
		if err != nil {
			t.Fatalf("ListChannelsForUser failed: %v", err)
		}
		for _, ch := range chs {
			if ch.IsIM {
				t.Fatalf("expected no IM channel when bots=nil, got %+v", ch)
			}
		}
	})

	t.Run("ts は実際の時刻 (µs) で振られ、同じ µs に重なっても SQLSTATE 23505 を検知して書き直して一意になること", func(t *testing.T) {
		db := openMigratedTestDB(t)

		fixed := time.Date(2026, 11, 26, 12, 0, 0, 123456000, time.UTC)
		nowFunc = func() time.Time { return fixed }
		t.Cleanup(func() { nowFunc = time.Now })

		var tss []string
		for i := 0; i < 5; i++ {
			m, err := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelGeneral, Username: "a", Text: "x"})
			if err != nil {
				t.Fatalf("CreateMessage failed: %v", err)
			}
			tss = append(tss, m.TS)
		}
		want := []string{"1795694400.123456", "1795694400.123457", "1795694400.123458", "1795694400.123459", "1795694400.123460"}
		for i := range want {
			if tss[i] != want[i] {
				t.Fatalf("ts = %v, want %v", tss, want)
			}
		}
		// 別のチャンネルなら同じ ts を使える (Slack と同じく ts はチャンネルの中で一意)
		m, err := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelKeel, Username: "a", Text: "x"})
		if err != nil || m.TS != "1795694400.123456" {
			t.Fatalf("expected the same ts in another channel, got %+v (err=%v)", m, err)
		}
	})

	t.Run("アラート一覧と通知一覧が分離され、絞り込みとページ送りができること", func(t *testing.T) {
		db := openMigratedTestDB(t)

		now := time.Now()
		firing, _ := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelAlertmanager, Username: "Alertmanager", Text: "firing", SourceKind: "alert", AlertStatus: "firing", FiredAt: &now})
		resolved, _ := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelAlertmanager, Username: "Alertmanager", Text: "was firing", SourceKind: "alert", AlertStatus: "firing", FiredAt: &now})
		// 解決の返信 (スレッドの中) は一覧に出ない
		if _, err := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelAlertmanager, ThreadTS: resolved.TS, Username: "Alertmanager", Text: "resolved", SourceKind: "alert", AlertStatus: "resolved"}); err != nil {
			t.Fatalf("reply failed: %v", err)
		}
		if _, err := db.UpdateAlertRoot(domain.ChannelAlertmanager, resolved.TS, domain.AlertRootUpdate{Status: "resolved", Level: "success", ResolvedAt: &now}); err != nil {
			t.Fatalf("UpdateAlertRoot failed: %v", err)
		}
		notice1, _ := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelArgoCD, Username: "Argo CD", Text: "synced", SourceKind: "notification"})
		notice2, _ := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelKeel, Username: "Keel", Text: "updated", SourceKind: "notification"})
		// 普通の会話は出ない
		if _, err := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelGeneral, Username: "a", Text: "hello"}); err != nil {
			t.Fatalf("chat failed: %v", err)
		}

		checkAlerts := func(filter domain.AlertFilter, want ...string) {
			t.Helper()
			items, _, err := db.ListAlerts(filter, "", 10)
			if err != nil {
				t.Fatalf("ListAlerts(%s) failed: %v", filter, err)
			}
			var got []string
			for _, it := range items {
				got = append(got, it.Message.TS)
			}
			if len(got) != len(want) {
				t.Fatalf("ListAlerts(%s) = %v, want %v", filter, got, want)
			}
			for i := range want {
				if got[i] != want[i] {
					t.Fatalf("ListAlerts(%s) = %v, want %v", filter, got, want)
				}
			}
		}
		checkAlerts(domain.AlertAll, resolved.TS, firing.TS)
		checkAlerts(domain.AlertFiring, firing.TS)
		checkAlerts(domain.AlertResolved, resolved.TS)

		if n, err := db.CountFiringAlerts(); err != nil || n != 1 {
			t.Fatalf("expected 1 firing alert, got %d (err=%v)", n, err)
		}
		// アラートのページ送り
		alertPage, hasMore, err := db.ListAlerts(domain.AlertAll, resolved.TS, 1)
		if err != nil || len(alertPage) != 1 || alertPage[0].Message.TS != firing.TS || hasMore {
			t.Fatalf("unexpected alert page: %+v hasMore=%v err=%v", alertPage, hasMore, err)
		}

		// 通知一覧は通知のみ返す
		notifs, hasMore, err := db.ListNotifications("", 10)
		if err != nil || hasMore || len(notifs) != 2 {
			t.Fatalf("ListNotifications failed: items=%+v hasMore=%v err=%v", notifs, hasMore, err)
		}
		if notifs[0].Message.TS != notice2.TS || notifs[0].ChannelName != "keel" ||
			notifs[1].Message.TS != notice1.TS || notifs[1].ChannelName != "argocd" {
			t.Fatalf("unexpected notifications: %+v", notifs)
		}
		// 通知のページ送り
		notifPage, hasMore, err := db.ListNotifications(notice2.TS, 1)
		if err != nil || len(notifPage) != 1 || notifPage[0].Message.TS != notice1.TS || hasMore {
			t.Fatalf("unexpected notif page: %+v hasMore=%v err=%v", notifPage, hasMore, err)
		}
	})

	t.Run("マイグレーション後の DB では C04GENERIC が削除され GetChannelByIDOrName で ID と名前の両方から解決できること", func(t *testing.T) {
		db := openMigratedTestDB(t)

		if _, err := db.GetChannelByID("C04GENERIC"); !errors.Is(err, usecase.ErrNotFound) {
			t.Fatalf("expected C04GENERIC channel deleted, got err=%v", err)
		}

		chByID, err := db.GetChannelByIDOrName(domain.ChannelGeneral)
		if err != nil || chByID.ID != domain.ChannelGeneral {
			t.Fatalf("GetChannelByIDOrName by ID failed: %+v err=%v", chByID, err)
		}
		chByName, err := db.GetChannelByIDOrName("ArgoCD")
		if err != nil || chByName.ID != domain.ChannelArgoCD {
			t.Fatalf("GetChannelByIDOrName by name failed: %+v err=%v", chByName, err)
		}
		if _, err := db.GetChannelByIDOrName("generic"); !errors.Is(err, usecase.ErrNotFound) {
			t.Fatalf("expected generic not found, got %v", err)
		}
	})

	t.Run("購読の登録・更新・ユーザー別一覧・削除が動作すること", func(t *testing.T) {
		db := openMigratedTestDB(t)

		sub := domain.PushSubscription{Endpoint: "https://push.example/1", P256dh: "p1", Auth: "a1"}
		if err := db.AddForUser(sub, "U01ALICE"); err != nil {
			t.Fatalf("AddForUser failed: %v", err)
		}
		// 同じ endpoint で user_id 空のまま更新しても既存の user_id が保持されること
		sub.P256dh = "p2"
		if err := db.AddForUser(sub, ""); err != nil {
			t.Fatalf("AddForUser update failed: %v", err)
		}
		aliceSubs := db.ListByUser("U01ALICE")
		if len(aliceSubs) != 1 || aliceSubs[0].P256dh != "p2" || aliceSubs[0].UserID != "U01ALICE" {
			t.Fatalf("unexpected Alice subscriptions: %+v", aliceSubs)
		}
		if len(db.List()) != 1 {
			t.Fatalf("expected 1 subscription total, got %d", len(db.List()))
		}
		db.Remove(sub.Endpoint)
		if len(db.List()) != 0 {
			t.Fatalf("expected 0 subscriptions after Remove, got %d", len(db.List()))
		}
	})
}
