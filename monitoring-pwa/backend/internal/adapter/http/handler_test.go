package httpadapter_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/labstack/echo/v4"

	httpadapter "github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/adapter/http"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgres"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgrestest"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/realtime"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

type sentChannelPush struct {
	channel domain.Channel
	payload domain.PushNotification
}

type mockSender struct {
	broadcasts    []domain.PushNotification
	userPayloads  map[string][]domain.PushNotification
	channelPushes []sentChannelPush
}

func (m *mockSender) Broadcast(_ context.Context, n domain.PushNotification) {
	m.broadcasts = append(m.broadcasts, n)
}

func (m *mockSender) BroadcastToUser(_ context.Context, userID string, n domain.PushNotification) {
	if m.userPayloads == nil {
		m.userPayloads = make(map[string][]domain.PushNotification)
	}
	m.userPayloads[userID] = append(m.userPayloads[userID], n)
}

func (m *mockSender) BroadcastToChannel(_ context.Context, ch domain.Channel, n domain.PushNotification) {
	m.channelPushes = append(m.channelPushes, sentChannelPush{channel: ch, payload: n})
}

func setupTestDB(t *testing.T) *postgres.DB {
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

func postJSON(t *testing.T, fn func(echo.Context) error, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	rec := httptest.NewRecorder()
	if err := fn(echo.New().NewContext(req, rec)); err != nil {
		if he, ok := err.(*echo.HTTPError); ok {
			rec.Code = he.Code
			return rec
		}
		t.Fatalf("%s failed: %v", path, err)
	}
	return rec
}

func postChannelWebhook(t *testing.T, fn func(echo.Context) error, channel, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/webhook/channels/"+channel, strings.NewReader(body))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	rec := httptest.NewRecorder()
	c := echo.New().NewContext(req, rec)
	c.SetParamNames("channel")
	c.SetParamValues(channel)
	if err := fn(c); err != nil {
		if he, ok := err.(*echo.HTTPError); ok {
			rec.Code = he.Code
			return rec
		}
		t.Fatalf("channel webhook %s failed: %v", channel, err)
	}
	return rec
}

func TestWebhookHandlers(t *testing.T) {
	t.Run("Alertmanager の発生と解決を 1 本のスレッドにまとめ、Push はスレッドへ飛ぶ", func(t *testing.T) {
		db := setupTestDB(t)
		sender := &mockSender{}
		alertUC := usecase.NewAlertUsecase(db, db, nil, sender, realtime.NewLocalLocker())
		notifyUC := usecase.NewNotificationUsecase(db, db, nil, sender)
		subUC := usecase.NewSubscriptionUsecase("pub", db, sender)
		h := httpadapter.NewWebhookHandler(alertUC, notifyUC, subUC)

		alert := func(status string) string {
			return `{"status":"` + status + `","alerts":[{"fingerprint":"f0e1d2c3b4a59687","status":"` + status + `",
				"labels":{"alertname":"PodCrashLooping","namespace":"default","severity":"critical"},
				"annotations":{"summary":"Pod is crash looping"},
				"generatorURL":"http://vm-grafana.nuage-monitoring-stack.svc/explore"}]}`
		}
		if rec := postJSON(t, h.AlertmanagerWebhook, "/webhook/alertmanager", alert("firing")); rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		msgs, _, _ := db.ListChannelMessagesAsc(domain.ChannelAlertmanager, "", 10)
		if len(msgs) != 1 || msgs[0].AlertStatus != "firing" {
			t.Fatalf("expected one firing thread, got %+v", msgs)
		}
		if len(sender.broadcasts) != 0 {
			t.Fatalf("expected no Broadcast calls, got %+v", sender.broadcasts)
		}
		if len(sender.channelPushes) != 1 ||
			sender.channelPushes[0].channel.ID != domain.ChannelAlertmanager ||
			sender.channelPushes[0].channel.IsIM ||
			sender.channelPushes[0].channel.DMUserID != "" ||
			sender.channelPushes[0].payload.URL != domain.ThreadURL(domain.ChannelAlertmanager, msgs[0].TS) ||
			sender.channelPushes[0].payload.TargetURL != "http://vm-grafana.nuage-monitoring-stack.svc/explore" {
			t.Fatalf("unexpected push: %+v", sender.channelPushes)
		}

		if rec := postJSON(t, h.AlertmanagerWebhook, "/webhook/alertmanager", alert("resolved")); rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}
		parent, replies, _ := db.GetThreadMessages(domain.ChannelAlertmanager, msgs[0].TS)
		if parent.AlertStatus != "resolved" || len(replies) != 1 {
			t.Fatalf("expected resolved thread with one reply, got %+v / %+v", parent, replies)
		}
		if len(sender.channelPushes) != 1 {
			t.Fatalf("resolved should not push, got %d", len(sender.channelPushes))
		}
	})

	t.Run("チャンネル指定 Webhook (Slack風と非推奨旧形式) と Keel の通知が対象チャンネルに投稿され Push が飛ぶ", func(t *testing.T) {
		db := setupTestDB(t)
		sender := &mockSender{}
		alertUC := usecase.NewAlertUsecase(db, db, nil, sender, realtime.NewLocalLocker())
		notifyUC := usecase.NewNotificationUsecase(db, db, nil, sender)
		subUC := usecase.NewSubscriptionUsecase("pub", db, sender)
		h := httpadapter.NewWebhookHandler(alertUC, notifyUC, subUC)

		// Slack 風ペイロード (blocks 付き、text に Markdown / mrkdwn 装飾あり)
		slackPayload := `{"username":"Argo CD","text":"**nuage-app** _synced_ (<https://argocd.wpcapp.net/applications/nuage|詳細>)","blocks":[{"type":"section","text":{"type":"mrkdwn","text":"*nuage-app synced*"}}],"level":"success","url":"https://argocd.wpcapp.net/applications/nuage","direct_open":true}`
		if rec := postChannelWebhook(t, h.ChannelWebhook, "argocd", slackPayload); rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}

		// blocks のみ (text 省略) でチャンネル ID 指定
		blocksOnlyPayload := `{"blocks":[{"type":"section","text":{"type":"mrkdwn","text":"*Deploy done*"}}]}`
		if rec := postChannelWebhook(t, h.ChannelWebhook, domain.ChannelGeneral, blocksOnlyPayload); rec.Code != http.StatusOK {
			t.Fatalf("expected 200 for blocks-only, got %d", rec.Code)
		}

		// 非推奨の既存形式 (title / body) も過渡期サポートとして受け付ける
		deprecatedPayload := `{"title":"Legacy Notice","body":"still works","level":"warning"}`
		if rec := postChannelWebhook(t, h.ChannelWebhook, "general", deprecatedPayload); rec.Code != http.StatusOK {
			t.Fatalf("expected 200 for deprecated payload, got %d", rec.Code)
		}

		k := `{"name":"monitoring-pwa","message":"updated to v1.2.3","type":"update"}`
		if rec := postJSON(t, h.KeelWebhook, "/webhook/keel", k); rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d", rec.Code)
		}

		argo, _, _ := db.ListChannelMessagesAsc(domain.ChannelArgoCD, "", 10)
		gen, _, _ := db.ListChannelMessagesAsc(domain.ChannelGeneral, "", 10)
		keel, _, _ := db.ListChannelMessagesAsc(domain.ChannelKeel, "", 10)
		if len(argo) != 1 || argo[0].SourceKind != "notification" || argo[0].URL != "https://argocd.wpcapp.net/applications/nuage" || argo[0].Blocks == "" {
			t.Fatalf("unexpected argocd messages: %+v", argo)
		}
		if len(gen) != 2 || gen[0].Text != "*Deploy done*" || !strings.Contains(gen[1].Text, "Legacy Notice") {
			t.Fatalf("unexpected general messages: %+v", gen)
		}
		if len(keel) != 1 || !strings.Contains(keel[0].Text, "updated to v1.2.3") {
			t.Fatalf("unexpected keel messages: %+v", keel)
		}
		if len(sender.broadcasts) != 0 {
			t.Fatalf("expected no Broadcast calls, got %+v", sender.broadcasts)
		}
		if len(sender.channelPushes) != 4 {
			t.Fatalf("expected 4 pushes, got %d", len(sender.channelPushes))
		}
		expectedChannels := []string{domain.ChannelArgoCD, domain.ChannelGeneral, domain.ChannelGeneral, domain.ChannelKeel}
		for i, wantID := range expectedChannels {
			ch := sender.channelPushes[i].channel
			if ch.ID != wantID || ch.IsIM || ch.DMUserID != "" {
				t.Fatalf("push %d: unexpected channel %+v (want id=%s, public)", i, ch, wantID)
			}
		}
		if p := sender.channelPushes[0].payload; p.URL != domain.ThreadURL(domain.ChannelArgoCD, argo[0].TS) || !p.DirectOpen ||
			p.Title != "Argo CD (#argocd)" || p.Body != "nuage-app synced (詳細)" {
			t.Fatalf("unexpected channel webhook push: %+v", p)
		}
		if p := sender.channelPushes[1].payload; p.Title != "Nuage Notify (#general)" || p.Body != "Deploy done" {
			t.Fatalf("unexpected blocks-only push: %+v", p)
		}
		if p := sender.channelPushes[2].payload; p.Title != "Legacy Notice" || p.Body != "still works" {
			t.Fatalf("unexpected deprecated push: %+v", p)
		}
		if p := sender.channelPushes[3].payload; p.URL != domain.ThreadURL(domain.ChannelKeel, keel[0].TS) || p.DirectOpen ||
			p.Title != "[Keel] monitoring-pwa 更新通知" || p.Body != "updated to v1.2.3" {
			t.Fatalf("unexpected keel push: %+v", p)
		}
	})

	t.Run("チャンネル指定 Webhook のエラー応答 (404 / 403 / 400)", func(t *testing.T) {
		db := setupTestDB(t)
		if err := db.EnsureUserChannels(
			[]domain.User{{ID: "U01ALICE", Name: "alice", DisplayName: "Alice"}},
			[]domain.BotIdentity{{AppID: "A01", UserID: "U01BOT", BotID: "B01BOT", Name: "nuage-bot", DisplayName: "nuage-bot"}},
		); err != nil {
			t.Fatalf("EnsureUserChannels failed: %v", err)
		}
		sender := &mockSender{}
		h := httpadapter.NewWebhookHandler(
			usecase.NewAlertUsecase(db, db, nil, sender, realtime.NewLocalLocker()),
			usecase.NewNotificationUsecase(db, db, nil, sender),
			usecase.NewSubscriptionUsecase("pub", db, sender),
		)

		// 存在しないチャンネル (廃止された generic を含む) -> 404
		if rec := postChannelWebhook(t, h.ChannelWebhook, "generic", `{"text":"hi"}`); rec.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for generic, got %d", rec.Code)
		}
		if rec := postChannelWebhook(t, h.ChannelWebhook, "unknown", `{"text":"hi"}`); rec.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for unknown, got %d", rec.Code)
		}
		// DM チャンネルへの投稿 -> 403
		dmID := domain.DMChannelID("U01ALICE", "U01BOT")
		if rec := postChannelWebhook(t, h.ChannelWebhook, dmID, `{"text":"hi"}`); rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for DM, got %d", rec.Code)
		}
		// 不正ペイロード -> 400
		if rec := postChannelWebhook(t, h.ChannelWebhook, "general", `{}`); rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for empty payload, got %d", rec.Code)
		}
		if rec := postChannelWebhook(t, h.ChannelWebhook, "general", `{"title":"only title"}`); rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for partial legacy payload, got %d", rec.Code)
		}
		if rec := postChannelWebhook(t, h.ChannelWebhook, "general", `{"blocks":{"type":"section"}}`); rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for invalid blocks, got %d", rec.Code)
		}
	})
}

func TestAlertsAndNotificationsAPI(t *testing.T) {
	db := setupTestDB(t)
	sender := &mockSender{}
	alertUC := usecase.NewAlertUsecase(db, db, nil, sender, realtime.NewLocalLocker())
	notifyUC := usecase.NewNotificationUsecase(db, db, nil, sender)
	if err := alertUC.HandleAlert(context.Background(), domain.IncomingAlert{Fingerprint: "0123456789abcdef", Status: "firing", Labels: map[string]string{"alertname": "A"}}); err != nil {
		t.Fatalf("HandleAlert failed: %v", err)
	}
	if _, err := notifyUC.PostNotification(context.Background(), domain.Notification{Channel: "keel", Username: "Keel", Text: "updated"}); err != nil {
		t.Fatalf("PostNotification failed: %v", err)
	}

	alertH := httpadapter.NewAlertHandler(alertUC)
	notifyH := httpadapter.NewNotificationHandler(notifyUC)

	getJSON := func(fn func(echo.Context) error, path string) (*httptest.ResponseRecorder, map[string]json.RawMessage) {
		rec := httptest.NewRecorder()
		err := fn(echo.New().NewContext(httptest.NewRequest(http.MethodGet, path, nil), rec))
		if he, ok := err.(*echo.HTTPError); ok {
			rec.Code = he.Code
			return rec, nil
		}
		if err != nil {
			t.Fatalf("%s failed: %v", path, err)
		}
		var body map[string]json.RawMessage
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("unmarshal failed: %v", err)
		}
		return rec, body
	}

	_, body := getJSON(alertH.ListAlerts, "/api/alerts")
	var items []httpadapter.ThreadItemDTO
	_ = json.Unmarshal(body["items"], &items)
	if len(items) != 1 || items[0].Message.AlertStatus != "firing" || items[0].ChannelName != "alertmanager" || string(body["firing_count"]) != "1" {
		t.Fatalf("unexpected /api/alerts response: items=%+v firing=%s", items, body["firing_count"])
	}
	if rec, _ := getJSON(alertH.ListAlerts, "/api/alerts?filter=notice"); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for notice filter on /api/alerts, got %d", rec.Code)
	}
	if rec, _ := getJSON(alertH.ListAlerts, "/api/alerts?filter=bogus"); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for bogus filter on /api/alerts, got %d", rec.Code)
	}

	_, nBody := getJSON(notifyH.ListNotifications, "/api/notifications")
	var nItems []httpadapter.ThreadItemDTO
	_ = json.Unmarshal(nBody["items"], &nItems)
	if len(nItems) != 1 || nItems[0].Message.SourceKind != "notification" || nItems[0].ChannelName != "keel" {
		t.Fatalf("unexpected /api/notifications response: %+v", nItems)
	}
}

type failingFeedRepo struct {
	usecase.MessageRepository
	listAlertsErr error
	listNotifErr  error
	countErr      error
}

func (f failingFeedRepo) ListAlerts(domain.AlertFilter, string, int) ([]domain.AlertItem, bool, error) {
	return nil, false, f.listAlertsErr
}

func (f failingFeedRepo) ListNotifications(string, int) ([]domain.NotificationItem, bool, error) {
	return nil, false, f.listNotifErr
}

func (f failingFeedRepo) CountFiringAlerts() (int, error) {
	return 0, f.countErr
}

func TestAlertsAndNotificationsAPI_Errors(t *testing.T) {
	t.Run("ListAlerts failure", func(t *testing.T) {
		h := httpadapter.NewAlertHandler(usecase.NewAlertUsecase(failingFeedRepo{listAlertsErr: errors.New("db down")}, nil, nil, nil, nil))
		rec := httptest.NewRecorder()
		err := h.ListAlerts(echo.New().NewContext(httptest.NewRequest(http.MethodGet, "/api/alerts", nil), rec))
		he := err.(*echo.HTTPError)
		if he.Code != http.StatusInternalServerError || he.Message != "failed to list alerts" {
			t.Fatalf("got (%d, %v)", he.Code, he.Message)
		}
	})

	t.Run("CountFiringAlerts failure", func(t *testing.T) {
		h := httpadapter.NewAlertHandler(usecase.NewAlertUsecase(failingFeedRepo{countErr: errors.New("db down")}, nil, nil, nil, nil))
		rec := httptest.NewRecorder()
		err := h.ListAlerts(echo.New().NewContext(httptest.NewRequest(http.MethodGet, "/api/alerts", nil), rec))
		he := err.(*echo.HTTPError)
		if he.Code != http.StatusInternalServerError || he.Message != "failed to count firing alerts" {
			t.Fatalf("got (%d, %v)", he.Code, he.Message)
		}
	})

	t.Run("ListNotifications failure", func(t *testing.T) {
		h := httpadapter.NewNotificationHandler(usecase.NewNotificationUsecase(nil, failingFeedRepo{listNotifErr: errors.New("db down")}, nil, nil))
		rec := httptest.NewRecorder()
		err := h.ListNotifications(echo.New().NewContext(httptest.NewRequest(http.MethodGet, "/api/notifications", nil), rec))
		he := err.(*echo.HTTPError)
		if he.Code != http.StatusInternalServerError || he.Message != "failed to list notifications" {
			t.Fatalf("got (%d, %v)", he.Code, he.Message)
		}
	})
}
