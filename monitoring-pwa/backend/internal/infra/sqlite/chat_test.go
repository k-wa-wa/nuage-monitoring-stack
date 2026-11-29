package sqlite

import (
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

func TestChatDBOperations(t *testing.T) {
	t.Run("TS単調増加・未読管理・検索・ユーザー別・bot別DM分離が動作すること", func(t *testing.T) {
		db, err := InitDB(filepath.Join(t.TempDir(), "chat.db"))
		if err != nil {
			t.Fatalf("InitDB failed: %v", err)
		}
		defer db.Close()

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
			Text:      "secret for alice",
		})
		if err != nil {
			t.Fatalf("CreateMessage failed: %v", err)
		}
		m2, err := db.CreateMessage(domain.CreateMessageParams{
			ChannelID: dmBob,
			UserID:    botNuage.UserID,
			BotID:     botNuage.BotID,
			Username:  botNuage.Name,
			Text:      "secret for bob",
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

		res, err := db.SearchMessages("secret", "", "U01ALICE", 20)
		if err != nil {
			t.Fatalf("SearchMessages failed: %v", err)
		}
		if len(res) != 1 || res[0].ChannelID != dmAlice || res[0].DMBotUserID != botNuage.UserID {
			t.Fatalf("expected only Alice's DM in search, got %+v", res)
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
		db, err := InitDB(filepath.Join(t.TempDir(), "zero_bots.db"))
		if err != nil {
			t.Fatalf("InitDB failed: %v", err)
		}
		defer db.Close()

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

	t.Run("dm_bot_user_id 列のない既存 DB でも migrateChatSchema で安全に列追加され、旧 DM 行を壊さないこと", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "legacy.db")
		rawConn, err := sql.Open("sqlite", dbPath)
		if err != nil {
			t.Fatalf("sql.Open failed: %v", err)
		}
		_, err = rawConn.Exec(`
			CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMP NOT NULL);
			INSERT INTO schema_migrations (version, applied_at) VALUES (3, '2026-11-28T00:00:00Z');
			CREATE TABLE channels (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				is_channel INTEGER NOT NULL DEFAULT 1,
				is_im INTEGER NOT NULL DEFAULT 0,
				dm_user_id TEXT NOT NULL DEFAULT '',
				topic TEXT NOT NULL DEFAULT '',
				purpose TEXT NOT NULL DEFAULT '',
				created_at TIMESTAMP NOT NULL
			);
			CREATE TABLE messages (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				channel_id TEXT NOT NULL,
				ts TEXT NOT NULL,
				thread_ts TEXT NOT NULL DEFAULT '',
				user_id TEXT NOT NULL DEFAULT '',
				bot_id TEXT NOT NULL DEFAULT '',
				username TEXT NOT NULL DEFAULT '',
				text TEXT NOT NULL,
				blocks TEXT NOT NULL DEFAULT '',
				level TEXT NOT NULL DEFAULT '',
				source_kind TEXT NOT NULL DEFAULT '',
				details TEXT NOT NULL DEFAULT '',
				url TEXT NOT NULL DEFAULT '',
				alert_status TEXT NOT NULL DEFAULT '',
				fired_at TIMESTAMP,
				resolved_at TIMESTAMP,
				created_at TIMESTAMP NOT NULL,
				updated_at TIMESTAMP NOT NULL,
				UNIQUE(channel_id, ts)
			);
			INSERT INTO channels (id, name, is_channel, is_im, dm_user_id, topic, purpose, created_at)
			VALUES ('D01ALICE', 'dm-alice', 0, 1, 'U01ALICE', 'old', 'old', '2026-11-28T00:00:00Z');
			INSERT INTO messages (channel_id, ts, user_id, username, text, created_at, updated_at)
			VALUES ('D01ALICE', '1700000001.000001', 'U01ALICE', 'Alice', 'legacy-dm-history', '2026-11-28T00:00:00Z', '2026-11-28T00:00:00Z');
		`)
		if err != nil {
			t.Fatalf("seed legacy schema failed: %v", err)
		}
		_ = rawConn.Close()

		db, err := InitDB(dbPath)
		if err != nil {
			t.Fatalf("InitDB on legacy schema failed: %v", err)
		}
		defer db.Close()

		users := []domain.User{{ID: "U01ALICE", Name: "alice", DisplayName: "Alice"}}
		bots := []domain.BotIdentity{{AppID: "A01NUAGE", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot", DisplayName: "nuage-bot"}}
		if err := db.EnsureUserChannels(users, bots); err != nil {
			t.Fatalf("EnsureUserChannels on migrated DB failed: %v", err)
		}
		ch, err := db.GetChannelByID(domain.DMChannelID("U01ALICE", "U01BOT"))
		if err != nil || ch.DMBotUserID != "U01BOT" {
			t.Fatalf("expected migrated DM channel with dm_bot_user_id=U01BOT, got %+v err=%v", ch, err)
		}

		// 旧 DM 行自体は dm_bot_user_id='' のまま残り、新規 DM と別レコードであること
		legacyCh, err := db.GetChannelByID("D01ALICE")
		if err != nil || legacyCh.DMBotUserID != "" {
			t.Fatalf("expected legacy DM channel preserved with empty dm_bot_user_id, got %+v err=%v", legacyCh, err)
		}
		legacyMsgs, _, err := db.ListChannelMessagesAsc("D01ALICE", "", 10)
		if err != nil || len(legacyMsgs) != 1 || legacyMsgs[0].Text != "legacy-dm-history" {
			t.Fatalf("expected legacy DM messages preserved, got %+v err=%v", legacyMsgs, err)
		}
	})

	t.Run("ts は実際の時刻 (µs) で振られ、同じ µs に重なっても書き直して一意になること", func(t *testing.T) {
		db, err := InitDB(filepath.Join(t.TempDir(), "ts.db"))
		if err != nil {
			t.Fatalf("InitDB failed: %v", err)
		}
		defer db.Close()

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

	t.Run("通知タブの一覧は、アラート・通知のスレッドの親だけを絞り込んで返すこと", func(t *testing.T) {
		db, err := InitDB(filepath.Join(t.TempDir(), "activity.db"))
		if err != nil {
			t.Fatalf("InitDB failed: %v", err)
		}
		defer db.Close()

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
		notice, _ := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelArgoCD, Username: "Argo CD", Text: "synced", SourceKind: "notification"})
		// 普通の会話は出ない
		if _, err := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelGeneral, Username: "a", Text: "hello"}); err != nil {
			t.Fatalf("chat failed: %v", err)
		}

		check := func(filter domain.ActivityFilter, want ...string) {
			t.Helper()
			items, _, err := db.ListActivity(filter, "", 10)
			if err != nil {
				t.Fatalf("ListActivity(%s) failed: %v", filter, err)
			}
			var got []string
			for _, it := range items {
				got = append(got, it.Message.TS)
			}
			if len(got) != len(want) {
				t.Fatalf("ListActivity(%s) = %v, want %v", filter, got, want)
			}
			for i := range want {
				if got[i] != want[i] {
					t.Fatalf("ListActivity(%s) = %v, want %v", filter, got, want)
				}
			}
		}
		check(domain.ActivityAll, notice.TS, resolved.TS, firing.TS)
		check(domain.ActivityFiring, firing.TS)
		check(domain.ActivityResolved, resolved.TS)
		check(domain.ActivityNotice, notice.TS)

		items, _, _ := db.ListActivity(domain.ActivityNotice, "", 10)
		if items[0].ChannelName != "argocd" {
			t.Fatalf("expected channel name argocd, got %q", items[0].ChannelName)
		}
		if n, err := db.CountFiringAlerts(); err != nil || n != 1 {
			t.Fatalf("expected 1 firing alert, got %d (err=%v)", n, err)
		}
		// before より古いものだけを返す (ページ送り)
		page, hasMore, err := db.ListActivity(domain.ActivityAll, notice.TS, 1)
		if err != nil || len(page) != 1 || page[0].Message.TS != resolved.TS || !hasMore {
			t.Fatalf("unexpected page: %+v hasMore=%v err=%v", page, hasMore, err)
		}
	})
}
