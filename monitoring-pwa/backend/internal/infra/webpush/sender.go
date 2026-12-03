package webpush

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"

	wp "github.com/SherClockHolmes/webpush-go"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

type pushPayloadDTO struct {
	Title      string `json:"title"`
	Body       string `json:"body"`
	URL        string `json:"url,omitempty"`
	TargetURL  string `json:"target_url,omitempty"`
	DirectOpen bool   `json:"direct_open,omitempty"`
	Level      string `json:"level,omitempty"`
	Tag        string `json:"tag,omitempty"`
	Silent     bool   `json:"silent,omitempty"`
}

// SendFunc は Web Push 送信関数のシグネチャである。
type SendFunc func(message []byte, s *wp.Subscription, options *wp.Options) (*http.Response, error)

// SenderOption は Sender の構成オプションである。
type SenderOption func(*Sender)

// WithSendFunc は Web Push の実送信関数を差し替える（主にテスト向け）。
func WithSendFunc(fn SendFunc) SenderOption {
	return func(s *Sender) {
		if fn != nil {
			s.sendNotification = fn
		}
	}
}

// Sender は VAPID キーペアを使用して、登録されたデバイスに Web Push 通知を送信する。
type Sender struct {
	publicKey        string
	privateKey       string
	subject          string
	subs             usecase.SubscriptionRepository
	notifSettings    usecase.ChannelNotificationRepository
	sendNotification SendFunc
}

// NewSender は新しい Sender を生成する。
func NewSender(
	publicKey, privateKey, subject string,
	subs usecase.SubscriptionRepository,
	notifSettings usecase.ChannelNotificationRepository,
	opts ...SenderOption,
) *Sender {
	s := &Sender{
		publicKey:        publicKey,
		privateKey:       privateKey,
		subject:          subject,
		subs:             subs,
		notifSettings:    notifSettings,
		sendNotification: wp.SendNotification,
	}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// Broadcast は登録されたすべてのデバイスに通知を送信する。
func (s *Sender) Broadcast(_ context.Context, n domain.PushNotification) {
	payload, err := EncodePayload(n)
	if err != nil {
		slog.Error("failed to encode push payload", "error", err)
		return
	}
	s.sendToSubscriptions(s.subs.List(), payload)
}

// BroadcastToUser は指定ユーザーに紐づくデバイスにのみ通知を送信する。
func (s *Sender) BroadcastToUser(_ context.Context, userID string, n domain.PushNotification) {
	if userID == "" {
		return
	}
	payload, err := EncodePayload(n)
	if err != nil {
		slog.Error("failed to encode push payload", "error", err)
		return
	}
	s.sendToSubscriptions(s.subs.ListByUser(userID), payload)
}

// BroadcastToChannel はチャンネル種別とユーザーごとのチャンネル通知設定に従って通知を送信する。
//   - DM チャンネルは対象ユーザー (ch.DMUserID) の購読のみを対象とする
//   - パブリックチャンネルは全購読を対象とし、ユーザー設定に応じて除外 (off) または無音化 (silent) する
func (s *Sender) BroadcastToChannel(_ context.Context, ch domain.Channel, n domain.PushNotification) {
	var subs []domain.PushSubscription
	if ch.IsIM {
		if ch.DMUserID == "" {
			return
		}
		subs = s.subs.ListByUser(ch.DMUserID)
	} else {
		subs = s.subs.List()
	}
	if len(subs) == 0 {
		return
	}
	modes, err := s.notifSettings.ListChannelNotificationModesByChannel(ch.ID)
	if err != nil {
		slog.Error("failed to list channel notification modes", "channel_id", ch.ID, "error", err)
		return
	}
	var normal, silent []domain.PushSubscription
	for _, sub := range subs {
		mode := domain.ChannelNotificationNormal
		if saved, ok := modes[sub.UserID]; ok && sub.UserID != "" {
			mode = saved
		}
		switch mode {
		case domain.ChannelNotificationNormal:
			normal = append(normal, sub)
		case domain.ChannelNotificationSilent:
			silent = append(silent, sub)
		}
	}
	n.Silent = false
	s.sendGroup(normal, n)
	n.Silent = true
	s.sendGroup(silent, n)
}

func (s *Sender) sendGroup(subs []domain.PushSubscription, n domain.PushNotification) {
	if len(subs) == 0 {
		return
	}
	payload, err := EncodePayload(n)
	if err != nil {
		slog.Error("failed to encode push payload", "error", err)
		return
	}
	s.sendToSubscriptions(subs, payload)
}

// EncodePayload はドメインの通知を Service Worker 向け Web Push JSON バイト列へ符号化する。
func EncodePayload(n domain.PushNotification) ([]byte, error) {
	dto := pushPayloadDTO{
		Title:      n.Title,
		Body:       n.Body,
		URL:        n.URL,
		TargetURL:  n.TargetURL,
		DirectOpen: n.DirectOpen,
		Level:      n.Level,
		Tag:        n.Tag,
		Silent:     n.Silent,
	}
	return json.Marshal(dto)
}

// sendToSubscriptions は購読一覧へ通知を送信し、404/410 応答の購読を削除する。
func (s *Sender) sendToSubscriptions(subs []domain.PushSubscription, payload []byte) {
	for _, sub := range subs {
		wpSub := wp.Subscription{
			Endpoint: sub.Endpoint,
			Keys: wp.Keys{
				P256dh: sub.P256dh,
				Auth:   sub.Auth,
			},
		}
		resp, err := s.sendNotification(payload, &wpSub, &wp.Options{
			Subscriber:      s.subject,
			VAPIDPublicKey:  s.publicKey,
			VAPIDPrivateKey: s.privateKey,
			TTL:             60,
			Urgency:         wp.UrgencyHigh,
		})
		if err != nil {
			slog.Error("push send failed", "endpoint", sub.Endpoint, "error", err)
			continue
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		switch {
		case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
			slog.Info("subscription expired, removing", "endpoint", sub.Endpoint)
			s.subs.Remove(sub.Endpoint)
		case resp.StatusCode >= 300:
			slog.Error("push service rejected notification", "endpoint", sub.Endpoint, "status", resp.StatusCode, "body", string(body))
		default:
			slog.Info("push sent", "endpoint", sub.Endpoint, "status", resp.StatusCode)
		}
	}
}
