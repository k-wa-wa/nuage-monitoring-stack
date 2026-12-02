package webpush_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"

	wp "github.com/SherClockHolmes/webpush-go"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgres"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgrestest"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/webpush"
)

type unavailableSettings struct{ *postgres.DB }

func (unavailableSettings) ListChannelNotificationModesByChannel(string) (map[string]domain.ChannelNotificationMode, error) {
	return nil, errors.New("settings unavailable")
}

type capturedPush struct {
	Endpoint string
	Payload  map[string]interface{}
}

func newSpySendFunc() (webpush.SendFunc, *[]capturedPush, *sync.Mutex) {
	var mu sync.Mutex
	var captured []capturedPush
	fn := func(message []byte, s *wp.Subscription, _ *wp.Options) (*http.Response, error) {
		var parsed map[string]interface{}
		_ = json.Unmarshal(message, &parsed)
		mu.Lock()
		captured = append(captured, capturedPush{
			Endpoint: s.Endpoint,
			Payload:  parsed,
		})
		mu.Unlock()
		return &http.Response{
			StatusCode: http.StatusCreated,
			Body:       io.NopCloser(strings.NewReader("")),
		}, nil
	}
	return fn, &captured, &mu
}

func setupPushTestDB(t *testing.T) *postgres.DB {
	t.Helper()
	dsn := postgrestest.CreateTestDSN(t)
	if err := postgres.MigrateUp(dsn); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	db, err := postgres.InitDB(dsn)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func TestSender_BroadcastToChannel_ModesAndIsolation(t *testing.T) {
	db := setupPushTestDB(t)

	users := []domain.User{
		{ID: "U01ALICE", Name: "alice", DisplayName: "Alice"},
		{ID: "U02BOB", Name: "bob", DisplayName: "Bob"},
	}
	bots := []domain.BotIdentity{
		{AppID: "A01", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot", DisplayName: "nuage-bot"},
	}
	if err := db.EnsureUserChannels(users, bots); err != nil {
		t.Fatalf("EnsureUserChannels failed: %v", err)
	}

	// Alice は iPhone と Mac の 2 端末を登録、Bob は 1 端末、さらに user_id 空の既存購読を 1 つ登録
	subs := []struct {
		endpoint string
		userID   string
	}{
		{"https://push.example/alice-iphone", "U01ALICE"},
		{"https://push.example/alice-mac", "U01ALICE"},
		{"https://push.example/bob-phone", "U02BOB"},
		{"https://push.example/legacy-anon", ""},
	}
	for _, s := range subs {
		if err := db.AddForUser(domain.PushSubscription{
			Endpoint: s.endpoint,
			P256dh:   "p256dh",
			Auth:     "auth",
			UserID:   s.userID,
		}, s.userID); err != nil {
			t.Fatalf("AddForUser(%s) failed: %v", s.endpoint, err)
		}
	}

	// Alice の設定: #alertmanager=normal, #keel=silent, #argocd=off, DM=silent
	// Bob の設定: #keel=off (Alice に波及しないこと、また Bob は #argocd 未設定なので normal)
	aliceDM := domain.DMChannelID("U01ALICE", "U01BOT")
	if err := db.SetChannelNotificationMode("U01ALICE", domain.ChannelAlertmanager, domain.ChannelNotificationNormal); err != nil {
		t.Fatal(err)
	}
	if err := db.SetChannelNotificationMode("U01ALICE", domain.ChannelKeel, domain.ChannelNotificationSilent); err != nil {
		t.Fatal(err)
	}
	if err := db.SetChannelNotificationMode("U01ALICE", domain.ChannelArgoCD, domain.ChannelNotificationOff); err != nil {
		t.Fatal(err)
	}
	if err := db.SetChannelNotificationMode("U01ALICE", aliceDM, domain.ChannelNotificationSilent); err != nil {
		t.Fatal(err)
	}
	if err := db.SetChannelNotificationMode("U02BOB", domain.ChannelKeel, domain.ChannelNotificationOff); err != nil {
		t.Fatal(err)
	}

	sendFn, captured, mu := newSpySendFunc()
	sender := webpush.NewSender("pub", "priv", "mailto:test@example.com", db, db, webpush.WithSendFunc(sendFn))
	drain := func() map[string]map[string]interface{} {
		t.Helper()
		mu.Lock()
		defer mu.Unlock()
		out := make(map[string]map[string]interface{}, len(*captured))
		for _, c := range *captured {
			if _, exists := out[c.Endpoint]; exists {
				t.Fatalf("duplicate push delivery to endpoint %s (captured=%d)", c.Endpoint, len(*captured))
			}
			out[c.Endpoint] = c.Payload
		}
		*captured = nil
		return out
	}

	ctx := context.Background()

	// 1. #alertmanager: 全員通常（silent フィールドなし）
	sender.BroadcastToChannel(ctx, domain.Channel{ID: domain.ChannelAlertmanager, Name: "alertmanager", IsChannel: true}, domain.PushNotification{
		Title: "[firing] DiskFull", Body: "Disk 95%",
	})
	got := drain()
	if len(got) != 4 {
		t.Fatalf("expected 4 deliveries for #alertmanager, got %d: %+v", len(got), got)
	}
	for ep, payload := range got {
		if _, hasSilent := payload["silent"]; hasSilent {
			t.Fatalf("expected no silent flag for normal channel on %s, got %+v", ep, payload)
		}
	}

	// 2. #keel: Alice 2端末は silent:true、Bob は除外 (off)、legacy は通常
	sender.BroadcastToChannel(ctx, domain.Channel{ID: domain.ChannelKeel, Name: "keel", IsChannel: true}, domain.PushNotification{
		Title: "[Keel] update", Body: "v1.2.3",
	})
	got = drain()
	if len(got) != 3 {
		t.Fatalf("expected 3 deliveries for #keel (bob excluded), got %d: %+v", len(got), got)
	}
	if _, ok := got["https://push.example/bob-phone"]; ok {
		t.Fatal("bob must be excluded from #keel push")
	}
	for _, ep := range []string{"https://push.example/alice-iphone", "https://push.example/alice-mac"} {
		if got[ep]["silent"] != true {
			t.Fatalf("expected silent:true for %s on #keel, got %+v", ep, got[ep])
		}
	}
	if _, hasSilent := got["https://push.example/legacy-anon"]["silent"]; hasSilent {
		t.Fatalf("expected legacy subscription to stay normal, got %+v", got["https://push.example/legacy-anon"])
	}

	// 3. #argocd: Alice 2端末は除外 (off)、Bob と legacy は通常
	sender.BroadcastToChannel(ctx, domain.Channel{ID: domain.ChannelArgoCD, Name: "argocd", IsChannel: true}, domain.PushNotification{
		Title: "Argo CD", Body: "Synced",
	})
	got = drain()
	if len(got) != 2 {
		t.Fatalf("expected 2 deliveries for #argocd (alice excluded), got %d: %+v", len(got), got)
	}
	if _, ok := got["https://push.example/alice-iphone"]; ok {
		t.Fatal("alice iphone must be excluded from #argocd")
	}
	if _, ok := got["https://push.example/alice-mac"]; ok {
		t.Fatal("alice mac must be excluded from #argocd")
	}

	// 4. DM (Alice): Alice 2端末のみに silent:true で届き、Bob や legacy には届かない
	sender.BroadcastToChannel(ctx, domain.Channel{ID: aliceDM, IsIM: true, DMUserID: "U01ALICE"}, domain.PushNotification{
		Title: "nuage-bot (DM)", Body: "hi alice",
	})
	got = drain()
	if len(got) != 2 {
		t.Fatalf("expected 2 deliveries for alice DM, got %d: %+v", len(got), got)
	}
	for _, ep := range []string{"https://push.example/alice-iphone", "https://push.example/alice-mac"} {
		if got[ep]["silent"] != true {
			t.Fatalf("expected silent:true for alice DM on %s, got %+v", ep, got[ep])
		}
	}

	// 5. DM (Alice -> off): Alice にも届かない
	if err := db.SetChannelNotificationMode("U01ALICE", aliceDM, domain.ChannelNotificationOff); err != nil {
		t.Fatal(err)
	}
	sender.BroadcastToChannel(ctx, domain.Channel{ID: aliceDM, IsIM: true, DMUserID: "U01ALICE"}, domain.PushNotification{
		Title: "nuage-bot (DM)", Body: "muted dm",
	})
	got = drain()
	if len(got) != 0 {
		t.Fatalf("expected 0 deliveries when DM is off, got %+v", got)
	}

	// 6. テスト通知 (Broadcast): チャンネル設定に関わらず全4端末へ通常配信
	sender.Broadcast(ctx, domain.PushNotification{
		Title: "テスト通知", Body: "ok",
	})
	got = drain()
	if len(got) != 4 {
		t.Fatalf("expected 4 deliveries for Broadcast test notification, got %d", len(got))
	}
	for ep, payload := range got {
		if _, hasSilent := payload["silent"]; hasSilent {
			t.Fatalf("test notification must not be silent on %s, got %+v", ep, payload)
		}
	}
	sender.BroadcastToChannel(ctx, domain.Channel{ID: aliceDM, IsIM: true}, domain.PushNotification{})
	if got := drain(); len(got) != 0 {
		t.Fatalf("unaddressed DM delivered to %v", got)
	}
	unavailable := webpush.NewSender("pub", "priv", "mailto:test@example.com", db, unavailableSettings{db}, webpush.WithSendFunc(sendFn))
	unavailable.BroadcastToChannel(ctx, domain.Channel{ID: domain.ChannelKeel, IsChannel: true}, domain.PushNotification{})
	if got := drain(); len(got) != 0 {
		t.Fatalf("delivered despite missing settings: %v", got)
	}

}
