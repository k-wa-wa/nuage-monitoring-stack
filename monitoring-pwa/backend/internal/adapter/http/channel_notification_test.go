package httpadapter_test

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	wp "github.com/SherClockHolmes/webpush-go"
	"golang.org/x/crypto/bcrypt"

	httpadapter "github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/adapter/http"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/realtime"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/webpush"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

func loginCookieForTest(t *testing.T, h http.Handler, passphrase string) *http.Cookie {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"passphrase":"`+passphrase+`"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("login failed (%d): %s", rec.Code, rec.Body.String())
	}
	for _, c := range rec.Result().Cookies() {
		if c.Name == usecase.SessionCookieName {
			return c
		}
	}
	t.Fatal("missing session cookie")
	return nil
}

type notificationTestSocket chan map[string]any

func (s notificationTestSocket) SendJSON(v any) error {
	if env, ok := v.(realtime.SocketEnvelope); ok {
		s <- env.Payload["event"].(map[string]any)
	}
	return nil
}

func TestChannelNotificationSettingsAPIAndDelivery(t *testing.T) {
	alicePass, bobPass := rand.Text(), rand.Text()
	hashAlice, _ := bcrypt.GenerateFromPassword([]byte(alicePass), bcrypt.MinCost)
	hashBob, _ := bcrypt.GenerateFromPassword([]byte(bobPass), bcrypt.MinCost)
	users := []domain.User{
		{ID: "U01ALICE", Name: "alice", DisplayName: "Alice", PassphraseHash: string(hashAlice)},
		{ID: "U02BOB", Name: "bob", DisplayName: "Bob", PassphraseHash: string(hashBob)},
	}
	bots := []domain.BotIdentity{
		{AppID: "A01NUAGE", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot", DisplayName: "nuage-bot"},
	}

	db := setupTestDB(t)
	if err := db.EnsureUserChannels(users, bots); err != nil {
		t.Fatalf("EnsureUserChannels failed: %v", err)
	}

	type sentRecord struct {
		endpoint string
		payload  map[string]interface{}
	}
	var mu sync.Mutex
	var sent []sentRecord
	sender := webpush.NewSender("pub", "priv", "mailto:test@example.com", db, db, webpush.WithSendFunc(
		func(message []byte, s *wp.Subscription, _ *wp.Options) (*http.Response, error) {
			var parsed map[string]interface{}
			_ = json.Unmarshal(message, &parsed)
			mu.Lock()
			sent = append(sent, sentRecord{endpoint: s.Endpoint, payload: parsed})
			mu.Unlock()
			return &http.Response{StatusCode: http.StatusCreated, Body: io.NopCloser(strings.NewReader(""))}, nil
		},
	))
	drainSent := func() map[string]map[string]interface{} {
		t.Helper()
		mu.Lock()
		defer mu.Unlock()
		out := make(map[string]map[string]interface{}, len(sent))
		for _, r := range sent {
			if _, exists := out[r.endpoint]; exists {
				t.Fatalf("duplicate push delivery to endpoint %s (sent=%d)", r.endpoint, len(sent))
			}
			out[r.endpoint] = r.payload
		}
		sent = nil
		return out
	}

	hub := realtime.NewHub()
	authUC := usecase.NewAuthUsecase([]byte(strings.Repeat("s", 32)), users)
	chatUC := usecase.NewChatUsecase(db, db, db, hub, hub, sender, bots...)
	alertUC := usecase.NewAlertUsecase(db, db, hub, sender, realtime.NewLocalLocker())
	notifyUC := usecase.NewNotificationUsecase(db, db, hub, sender)
	subUC := usecase.NewSubscriptionUsecase("pub", db, sender)

	e := httpadapter.NewRouter(httpadapter.Dependencies{
		Auth:         authUC,
		Chat:         chatUC,
		Alert:        alertUC,
		Notification: notifyUC,
		Subscription: subUC,
	})

	aliceCookie := loginCookieForTest(t, e, alicePass)
	bobCookie := loginCookieForTest(t, e, bobPass)

	// 1. 購読を登録 (Alice: 2端末, Bob: 1端末)
	subscribeDevice := func(cookie *http.Cookie, endpoint string) {
		body := `{"endpoint":"` + endpoint + `","keys":{"p256dh":"k","auth":"a"}}`
		req := httptest.NewRequest(http.MethodPost, "/api/subscribe", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("subscribe %s failed: %d", endpoint, rec.Code)
		}
	}
	subscribeDevice(aliceCookie, "https://push.example/alice-iphone")
	subscribeDevice(aliceCookie, "https://push.example/alice-mac")
	subscribeDevice(bobCookie, "https://push.example/bob-phone")

	// 2. 認証・エラー系
	unauthReq := httptest.NewRequest(http.MethodPut, "/api/channels/"+domain.ChannelKeel+"/notification", strings.NewReader(`{"mode":"silent"}`))
	unauthReq.Header.Set("Content-Type", "application/json")
	unauthRec := httptest.NewRecorder()
	e.ServeHTTP(unauthRec, unauthReq)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 unauthenticated, got %d", unauthRec.Code)
	}

	putNotif := func(cookie *http.Cookie, chID, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPut, "/api/channels/"+chID+"/notification", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		return rec
	}

	if rec := putNotif(aliceCookie, "C99UNKNOWN", `{"mode":"silent"}`); rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 unknown channel, got %d", rec.Code)
	}
	bobDM := domain.DMChannelID("U02BOB", "U01BOT")
	if rec := putNotif(aliceCookie, bobDM, `{"mode":"off"}`); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 accessing another user's DM, got %d", rec.Code)
	}
	if rec := putNotif(aliceCookie, domain.ChannelKeel, `{"mode":"bogus"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 invalid mode, got %d", rec.Code)
	}

	// 3. Alice が #keel を silent, #argocd を off, #alertmanager を normal に設定
	if rec := putNotif(aliceCookie, domain.ChannelKeel, `{"mode":"silent"}`); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 setting keel silent, got %d: %s", rec.Code, rec.Body.String())
	}
	if rec := putNotif(aliceCookie, domain.ChannelArgoCD, `{"mode":"off"}`); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 setting argocd off, got %d: %s", rec.Code, rec.Body.String())
	}

	// 4. GET /api/channels/:id/notification と /api/bootstrap でユーザーごとに独立して取得できること
	getMode := func(cookie *http.Cookie, chID string) string {
		req := httptest.NewRequest(http.MethodGet, "/api/channels/"+chID+"/notification", nil)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("get notification %s failed: %d", chID, rec.Code)
		}
		var out struct {
			Mode string `json:"mode"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out.Mode
	}
	if rec := putNotif(aliceCookie, domain.ChannelKeel, `{}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing mode: got %d", rec.Code)
	}
	if m := getMode(loginCookieForTest(t, e, alicePass), domain.ChannelKeel); m != "silent" {
		t.Fatalf("alice keel mode = %q, want silent", m)
	}
	if m := getMode(aliceCookie, domain.ChannelArgoCD); m != "off" {
		t.Fatalf("alice argocd mode = %q, want off", m)
	}
	if m := getMode(aliceCookie, domain.ChannelAlertmanager); m != "normal" {
		t.Fatalf("alice alertmanager mode = %q, want normal", m)
	}
	if m := getMode(bobCookie, domain.ChannelKeel); m != "normal" {
		t.Fatalf("bob keel mode = %q, want normal", m)
	}

	bootReq := httptest.NewRequest(http.MethodGet, "/api/bootstrap", nil)
	bootReq.AddCookie(aliceCookie)
	bootRec := httptest.NewRecorder()
	e.ServeHTTP(bootRec, bootReq)
	var bootRes struct {
		Channels []httpadapter.ChannelDTO `json:"channels"`
	}
	_ = json.Unmarshal(bootRec.Body.Bytes(), &bootRes)
	modeByID := map[string]string{}
	for _, ch := range bootRes.Channels {
		modeByID[ch.ID] = ch.NotificationMode
	}
	if modeByID[domain.ChannelKeel] != "silent" || modeByID[domain.ChannelArgoCD] != "off" || modeByID[domain.ChannelAlertmanager] != "" {
		t.Fatalf("unexpected bootstrap notification modes: %+v", modeByID)
	}

	// 5. 各通知経路で配信結果を確認
	// 5a. Alertmanager 発報と再発報 （再発報前に Alice がオフへ切り替える）
	alertBody := `{"status":"firing","alerts":[{"fingerprint":"fp-1","status":"firing","labels":{"alertname":"DiskFull","severity":"critical"},"annotations":{"summary":"95%"}}]}`
	for i := 0; i < 2; i++ {
		if i == 1 {
			if rec := putNotif(aliceCookie, domain.ChannelAlertmanager, `{"mode":"off"}`); rec.Code != http.StatusOK {
				t.Fatal(rec.Body.String())
			}
		}
		req := httptest.NewRequest(http.MethodPost, "/webhook/alertmanager", strings.NewReader(alertBody))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("alertmanager webhook %d failed: %d", i, rec.Code)
		}
		got := drainSent()
		if (i == 0 && len(got) != 3) || (i == 1 && (len(got) != 1 || got["https://push.example/bob-phone"] == nil)) {
			t.Fatalf("unexpected recipients for alert %d: %v", i, got)
		}
	}

	// 5b. Keel Webhook (#keel: Alice 2端末 silent:true, Bob normal)
	keelReq := httptest.NewRequest(http.MethodPost, "/webhook/keel", strings.NewReader(`{"name":"app","message":"updated","type":"update"}`))
	keelReq.Header.Set("Content-Type", "application/json")
	keelRec := httptest.NewRecorder()
	e.ServeHTTP(keelRec, keelReq)
	if keelRec.Code != http.StatusOK {
		t.Fatalf("keel webhook failed: %d", keelRec.Code)
	}
	got := drainSent()
	if len(got) != 3 {
		t.Fatalf("keel: expected 3 pushes, got %d", len(got))
	}
	if got["https://push.example/alice-iphone"]["silent"] != true || got["https://push.example/alice-mac"]["silent"] != true {
		t.Fatalf("expected silent:true on alice devices, got %+v", got)
	}
	if _, hasSilent := got["https://push.example/bob-phone"]["silent"]; hasSilent {
		t.Fatalf("expected normal push on bob device, got %+v", got["https://push.example/bob-phone"])
	}

	// 購読解除した端末は配信対象から外れ、再登録すると保存済みの無音設定を引き継ぐ。
	unsub := httptest.NewRequest(http.MethodPost, "/api/unsubscribe", strings.NewReader(`{"endpoint":"https://push.example/alice-mac"}`))
	unsub.Header.Set("Content-Type", "application/json")
	unsub.AddCookie(aliceCookie)
	unsubRec := httptest.NewRecorder()
	e.ServeHTTP(unsubRec, unsub)
	if unsubRec.Code != http.StatusNoContent {
		t.Fatal(unsubRec.Code)
	}
	keelChannel := domain.Channel{ID: domain.ChannelKeel, IsChannel: true}
	sender.BroadcastToChannel(context.Background(), keelChannel, domain.PushNotification{})
	if sent := drainSent(); len(sent) != 2 || sent["https://push.example/alice-mac"] != nil {
		t.Fatal(sent)
	}
	subscribeDevice(aliceCookie, "https://push.example/alice-mac")
	sender.BroadcastToChannel(context.Background(), keelChannel, domain.PushNotification{})
	if sent := drainSent(); len(sent) != 3 || sent["https://push.example/alice-mac"]["silent"] != true {
		t.Fatal(sent)
	}

	// 5c. #argocd Webhook (Alice off -> 除外, Bob normal -> 1件のみ配信、ただしメッセージ履歴は DB に残る)
	socket := make(notificationTestSocket, 1)
	_, disconnect, err := hub.RegisterSocket(bots[0], socket)
	if err != nil {
		t.Fatal(err)
	}
	browser, cancel := hub.SubscribeBrowser("U01ALICE")
	defer cancel()
	argoReq := httptest.NewRequest(http.MethodPost, "/webhook/channels/argocd", strings.NewReader(`{"text":"sync done"}`))
	argoReq.Header.Set("Content-Type", "application/json")
	argoRec := httptest.NewRecorder()
	e.ServeHTTP(argoRec, argoReq)
	if argoRec.Code != http.StatusOK {
		t.Fatalf("argocd webhook failed: %d", argoRec.Code)
	}
	got = drainSent()
	if len(got) != 1 || got["https://push.example/bob-phone"] == nil {
		t.Fatalf("expected only bob push on #argocd, got %+v", got)
	}
	disconnect()
	select {
	case event := <-browser:
		if event.ChannelID != domain.ChannelArgoCD || event.Message == nil || event.Message.Text != "sync done" {
			t.Fatal(event)
		}
	default:
		t.Fatal("missing SSE event for muted user")
	}
	select {
	case event := <-socket:
		if event["channel"] != domain.ChannelArgoCD || event["text"] != "sync done" {
			t.Fatal(event)
		}
	default:
		t.Fatal("missing bot event")
	}
	// 履歴は Alice からも読める
	msgReq := httptest.NewRequest(http.MethodGet, "/api/channels/"+domain.ChannelArgoCD+"/messages", nil)
	msgReq.AddCookie(aliceCookie)
	msgRec := httptest.NewRecorder()
	e.ServeHTTP(msgRec, msgReq)
	if msgRec.Code != http.StatusOK || !strings.Contains(msgRec.Body.String(), "sync done") {
		t.Fatalf("expected message preserved in #argocd for alice, got %d: %s", msgRec.Code, msgRec.Body.String())
	}

	// 5d. パブリックチャンネルへの bot 投稿 (Alice が #general を off にした状態で bot が投稿)
	if rec := putNotif(aliceCookie, domain.ChannelGeneral, `{"mode":"off"}`); rec.Code != http.StatusOK {
		t.Fatalf("failed to set general off: %d", rec.Code)
	}
	if _, err := chatUC.PostBotMessage(context.Background(), bots[0], domain.ChannelGeneral, "", "", "bot message", ""); err != nil {
		t.Fatalf("PostBotMessage failed: %v", err)
	}
	got = drainSent()
	if len(got) != 1 || got["https://push.example/bob-phone"] == nil {
		t.Fatalf("expected only bob push on bot public channel post, got %+v", got)
	}

	// 5d-2. 既読更新は通知オフのチャンネルでも通常どおり動作する
	readReq := httptest.NewRequest(http.MethodPost, "/api/channels/"+domain.ChannelArgoCD+"/read", strings.NewReader(`{}`))
	readReq.Header.Set("Content-Type", "application/json")
	readReq.AddCookie(aliceCookie)
	readRec := httptest.NewRecorder()
	e.ServeHTTP(readRec, readReq)
	if readRec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 mark read on off channel, got %d", readRec.Code)
	}

	// 5d-3. DM チャンネルへの bot 投稿: 対象ユーザーのみに配信され、設定なしは通常通知となる
	aliceDM := domain.DMChannelID("U01ALICE", "U01BOT")
	if _, err := chatUC.PostBotMessage(context.Background(), bots[0], aliceDM, "", "", "hello alice dm", ""); err != nil {
		t.Fatalf("PostBotMessage DM failed: %v", err)
	}
	got = drainSent()
	if len(got) != 2 || got["https://push.example/alice-iphone"] == nil || got["https://push.example/alice-mac"] == nil {
		t.Fatalf("expected only alice devices for DM push, got %+v", got)
	}

	// 5e. テスト通知: チャンネル設定に関係なく全員に届く
	testReq := httptest.NewRequest(http.MethodPost, "/api/test-notify", strings.NewReader(`{}`))
	testReq.Header.Set("Content-Type", "application/json")
	testReq.AddCookie(aliceCookie)
	testRec := httptest.NewRecorder()
	e.ServeHTTP(testRec, testReq)
	if testRec.Code != http.StatusOK {
		t.Fatalf("expected 200 test-notify, got %d", testRec.Code)
	}
	got = drainSent()
	if len(got) != 3 {
		t.Fatalf("expected all 3 devices to receive test-notify, got %d", len(got))
	}

	// 5f. off から normal に戻したら再び配信される
	if rec := putNotif(aliceCookie, domain.ChannelArgoCD, `{"mode":"normal"}`); rec.Code != http.StatusOK {
		t.Fatalf("failed to restore argocd normal: %d", rec.Code)
	}
	argoReq2 := httptest.NewRequest(http.MethodPost, "/webhook/channels/argocd", strings.NewReader(`{"text":"sync again"}`))
	argoReq2.Header.Set("Content-Type", "application/json")
	argoRec2 := httptest.NewRecorder()
	e.ServeHTTP(argoRec2, argoReq2)
	got = drainSent()
	if len(got) != 3 {
		t.Fatalf("expected 3 pushes after restoring normal, got %d", len(got))
	}
}
