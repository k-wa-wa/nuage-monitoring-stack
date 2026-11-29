package httpadapter

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/labstack/echo/v4"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/adapter/slackapi"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

// WebhookHandler は Alertmanager・チャンネル指定・Keel Webhook とテスト通知を受け取る。
type WebhookHandler struct {
	alertUC  *usecase.AlertUsecase
	notifyUC *usecase.NotificationUsecase
	subUC    *usecase.SubscriptionUsecase
}

// NewWebhookHandler は新しい WebhookHandler を生成する。
func NewWebhookHandler(
	alertUC *usecase.AlertUsecase,
	notifyUC *usecase.NotificationUsecase,
	subUC *usecase.SubscriptionUsecase,
) *WebhookHandler {
	return &WebhookHandler{
		alertUC:  alertUC,
		notifyUC: notifyUC,
		subUC:    subUC,
	}
}

type alertmanagerAlertDTO struct {
	Fingerprint  string            `json:"fingerprint"`
	Status       string            `json:"status"`
	Labels       map[string]string `json:"labels"`
	Annotations  map[string]string `json:"annotations"`
	GeneratorURL string            `json:"generatorURL"`
}

type alertmanagerWebhookDTO struct {
	Status      string                 `json:"status"`
	ExternalURL string                 `json:"externalURL"`
	Alerts      []alertmanagerAlertDTO `json:"alerts"`
}

type channelWebhookDTO struct {
	// 正規形式 (Slack 風)
	Text     string          `json:"text"`
	Blocks   json.RawMessage `json:"blocks,omitempty"`
	Username string          `json:"username,omitempty"`
	// 任意の付加情報
	Level      string `json:"level,omitempty"`
	URL        string `json:"url,omitempty"`
	TargetURL  string `json:"target_url,omitempty"`
	Details    string `json:"details,omitempty"`
	DirectOpen bool   `json:"direct_open,omitempty"`
	// 既存形式 (title / body) は非推奨であり将来廃止する。過渡期サポート用フィールド。
	Title string `json:"title,omitempty"`
	Body  string `json:"body,omitempty"`
}

type keelWebhookDTO struct {
	Name    string `json:"name"`
	Message string `json:"message"`
	Type    string `json:"type"`
	Event   *struct {
		Message string `json:"message"`
		Type    string `json:"type"`
	} `json:"event,omitempty"`
}

type testNotifyRequestDTO struct {
	Title      string `json:"title"`
	Body       string `json:"body"`
	URL        string `json:"url,omitempty"`
	TargetURL  string `json:"target_url,omitempty"`
	DirectOpen bool   `json:"direct_open,omitempty"`
	Level      string `json:"level,omitempty"`
	Tag        string `json:"tag,omitempty"`
}

// AlertmanagerWebhook は Alertmanager の通知を受け、アラートごとにその回のスレッドへ反映する。
func (h *WebhookHandler) AlertmanagerWebhook(c echo.Context) error {
	var wh alertmanagerWebhookDTO
	if err := c.Bind(&wh); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "invalid alertmanager payload")
	}
	failed := 0
	for _, alert := range wh.Alerts {
		details, _ := json.Marshal(alert)
		in := domain.IncomingAlert{
			Fingerprint:  alert.Fingerprint,
			Status:       alert.Status,
			Labels:       alert.Labels,
			Annotations:  alert.Annotations,
			GeneratorURL: alert.GeneratorURL,
			Details:      string(details),
		}
		if err := h.alertUC.HandleAlert(c.Request().Context(), in); err != nil {
			failed++
			slog.Error("failed to handle alert", "alertname", alert.Labels["alertname"], "status", alert.Status, "error", err)
		}
	}
	if failed > 0 {
		// Alertmanager に失敗を返し、再送してもらう
		return echo.NewHTTPError(http.StatusInternalServerError, fmt.Sprintf("failed to handle %d alert(s)", failed))
	}
	return c.NoContent(http.StatusOK)
}

// ChannelWebhook は URL パスで指定されたチャンネルに Slack 風ペイロード（過渡期として旧形式も許容）で通知を投稿する。
func (h *WebhookHandler) ChannelWebhook(c echo.Context) error {
	channelParam := strings.TrimPrefix(strings.TrimSpace(c.Param("channel")), "#")
	if channelParam == "" {
		return echo.NewHTTPError(http.StatusBadRequest, "channel is required")
	}

	var req channelWebhookDTO
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "invalid webhook payload")
	}

	blocksJSON, err := slackapi.ExtractBlocksJSON(req.Blocks)
	if err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "invalid blocks")
	}
	if blocksJSON == "[]" {
		blocksJSON = ""
	}

	targetURL := strings.TrimSpace(req.URL)
	if targetURL == "" {
		targetURL = strings.TrimSpace(req.TargetURL)
	}

	notif := domain.Notification{
		Channel:    channelParam,
		Username:   strings.TrimSpace(req.Username),
		Level:      strings.TrimSpace(req.Level),
		Details:    req.Details,
		URL:        targetURL,
		DirectOpen: req.DirectOpen,
	}

	hasText := strings.TrimSpace(req.Text) != ""
	hasBlocks := blocksJSON != ""
	switch {
	case hasText || hasBlocks:
		text := req.Text
		if !hasText && hasBlocks {
			text = slackapi.ExtractTextFromBlocks(blocksJSON)
		}
		notif.Text = text
		notif.Blocks = blocksJSON
	case strings.TrimSpace(req.Title) != "" || strings.TrimSpace(req.Body) != "":
		// 既存形式 (title / body) は非推奨であり将来廃止する。移行期間中の過渡期サポートとして受け付ける。
		if strings.TrimSpace(req.Title) == "" || strings.TrimSpace(req.Body) == "" {
			return echo.NewHTTPError(http.StatusBadRequest, "title and body are required")
		}
		slog.Warn("deprecated webhook payload format (title/body) used; this format is deprecated and will be removed in the future", "channel", channelParam)
		notif.Title = req.Title
		notif.Body = req.Body
	default:
		return echo.NewHTTPError(http.StatusBadRequest, "text or blocks is required")
	}

	if _, err := h.notifyUC.PostNotification(c.Request().Context(), notif); err != nil {
		switch {
		case errors.Is(err, usecase.ErrChannelNotFound):
			return echo.NewHTTPError(http.StatusNotFound, "channel not found")
		case errors.Is(err, usecase.ErrForbidden):
			return echo.NewHTTPError(http.StatusForbidden, "cannot post webhook to DM channel")
		case errors.Is(err, usecase.ErrInvalidInput):
			return echo.NewHTTPError(http.StatusBadRequest, "text or blocks is required")
		default:
			slog.Error("failed to post channel notification", "channel", channelParam, "error", err)
			return echo.NewHTTPError(http.StatusInternalServerError, "failed to save notification")
		}
	}
	return c.NoContent(http.StatusOK)
}

// KeelWebhook は Keel からの自動更新通知を受け、#keel に投稿する。
func (h *WebhookHandler) KeelWebhook(c echo.Context) error {
	var req keelWebhookDTO
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "invalid keel webhook payload")
	}
	name := req.Name
	if name == "" {
		name = "Keel"
	}
	body := req.Message
	if body == "" && req.Event != nil {
		body = req.Event.Message
	}
	if body == "" {
		body = fmt.Sprintf("%s のイメージ更新が実行された。", name)
	}
	details, _ := json.Marshal(req)
	if _, err := h.notifyUC.PostNotification(c.Request().Context(), domain.Notification{
		Channel:   domain.ChannelKeel,
		Username:  "Keel",
		Text:      fmt.Sprintf("**[Keel] %s 更新通知**\n%s", name, body),
		PushTitle: fmt.Sprintf("[Keel] %s 更新通知", name),
		PushBody:  body,
		Level:     "info",
		Details:   string(details),
	}); err != nil {
		slog.Error("failed to post keel notification", "error", err)
		return echo.NewHTTPError(http.StatusInternalServerError, "failed to save notification")
	}
	return c.NoContent(http.StatusOK)
}

// TestNotify は疎通確認のためのテスト通知を送信する (履歴には残さない)。
func (h *WebhookHandler) TestNotify(c echo.Context) error {
	var req testNotifyRequestDTO
	if err := c.Bind(&req); err != nil {
		return echo.NewHTTPError(http.StatusBadRequest, "invalid request body")
	}
	h.subUC.SendTestNotification(c.Request().Context(), domain.PushNotification{
		Title:      req.Title,
		Body:       req.Body,
		URL:        req.URL,
		TargetURL:  req.TargetURL,
		DirectOpen: req.DirectOpen,
		Level:      req.Level,
		Tag:        req.Tag,
	})
	return c.NoContent(http.StatusOK)
}
