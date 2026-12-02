package usecase

import (
	"context"
	"errors"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

var (
	ErrNotFound          = errors.New("not found")
	ErrChannelNotFound   = errors.New("channel not found")
	ErrChannelFetch      = errors.New("failed to fetch channel")
	ErrThreadNotFound    = errors.New("thread parent not found")
	ErrThreadVerify      = errors.New("failed to verify thread parent")
	ErrCountFiringAlerts = errors.New("failed to count firing alerts")
	ErrForbidden         = errors.New("forbidden")
	ErrCantUpdateMessage = errors.New("cant update message")
	ErrInvalidInput      = errors.New("invalid input")
	ErrInvalidPassphrase = errors.New("invalid passphrase")
	ErrInvalidSession    = errors.New("invalid or expired session")
	ErrTooManyRequests   = errors.New("too many login attempts")
	ErrRequestCancelled  = errors.New("request cancelled")
	ErrInvalidAuth       = errors.New("invalid auth")
	ErrInvalidName       = errors.New("invalid reaction name")
	ErrAlreadyReacted    = errors.New("already reacted")
	ErrNoReaction        = errors.New("no reaction")
)

// ChannelRepository はチャンネルと既読位置の永続化ポートである。
type ChannelRepository interface {
	EnsureUserChannels(users []domain.User, bots []domain.BotIdentity) error
	GetChannelByID(id string) (*domain.Channel, error)
	GetChannelByIDOrName(idOrName string) (*domain.Channel, error)
	ListChannelsForUser(userID string) ([]domain.Channel, error)
	ListAllChannels(includePublic, includeIM bool) ([]domain.Channel, error)
	MarkChannelRead(userID, channelID, ts string) error
}

// ChannelNotificationRepository はユーザーごとのチャンネルプッシュ通知設定の永続化ポートである。
type ChannelNotificationRepository interface {
	GetChannelNotificationMode(userID, channelID string) (domain.ChannelNotificationMode, error)
	SetChannelNotificationMode(userID, channelID string, mode domain.ChannelNotificationMode) error
	ListChannelNotificationModesByChannel(channelID string) (map[string]domain.ChannelNotificationMode, error)
}

// MessageRepository はメッセージ・スレッド・検索・アラート・通知一覧の永続化ポートである。
type MessageRepository interface {
	CreateMessage(p domain.CreateMessageParams) (*domain.Message, error)
	UpdateMessage(channelID, ts, text, blocks string) (*domain.Message, error)
	UpdateAlertRoot(channelID, ts string, u domain.AlertRootUpdate) (*domain.Message, error)
	AddReaction(channelID, ts, userID, name string) error
	RemoveReaction(channelID, ts, userID, name string) error
	GetMessageByTS(channelID, ts string) (*domain.Message, error)
	ListChannelMessagesDesc(channelID, oldest, latest string, inclusive bool, limit int) ([]domain.Message, bool, error)
	ListChannelMessagesAsc(channelID, beforeTS string, limit int) ([]domain.Message, bool, error)
	GetThreadMessages(channelID, parentTS string) (*domain.Message, []domain.Message, error)
	SearchMessages(query, channelID, userID string, limit int) ([]domain.SearchResult, error)
	ListAlerts(filter domain.AlertFilter, beforeTS string, limit int) ([]domain.AlertItem, bool, error)
	ListNotifications(beforeTS string, limit int) ([]domain.NotificationItem, bool, error)
	CountFiringAlerts() (int, error)
}

// AlertStateRepository は発生中アラートのスレッド追跡状態の永続化ポートである。
type AlertStateRepository interface {
	GetAlertState(fingerprint string) (*domain.AlertState, error)
	SetAlertOpenThread(fingerprint, alertname, threadTS string) error
	ListOpenAlerts() ([]domain.AlertState, error)
}

// SubscriptionRepository は Web Push 購読の永続化ポートである。
type SubscriptionRepository interface {
	AddForUser(sub domain.PushSubscription, userID string) error
	Remove(endpoint string)
	List() []domain.PushSubscription
	ListByUser(userID string) []domain.PushSubscription
}

// PushSender は Web Push 通知を送信するポートである。
type PushSender interface {
	Broadcast(ctx context.Context, n domain.PushNotification)
	BroadcastToUser(ctx context.Context, userID string, n domain.PushNotification)
	BroadcastToChannel(ctx context.Context, ch domain.Channel, n domain.PushNotification)
}

// AlertLister は Alertmanager に今あるアラート一覧を取得するポートである。
type AlertLister interface {
	ListAlerts(ctx context.Context) ([]domain.ActiveAlert, error)
}

// Locker はキー単位の排他制御ポートである。
type Locker interface {
	Lock(ctx context.Context, key string) (unlock func(), err error)
}

// EventPublisher はメッセージの作成・更新をブラウザ (SSE) と bot (Socket Mode) へ配信するポートである。
type EventPublisher interface {
	PublishMessageCreated(ch domain.Channel, msg domain.Message) (deliveredToBot bool)
	PublishMessageUpdated(ch domain.Channel, msg domain.Message)
	IsBotOnline(botUserID string) bool
	IsAnyBotOnline() bool
}

// BrowserEventSubscriber はブラウザ向け SSE ストリームの購読ポートである。
type BrowserEventSubscriber interface {
	SubscribeBrowser(userID string) (<-chan domain.BrowserEvent, func())
	IsBotOnline(botUserID string) bool
}

// SocketSession は接続中の Socket Mode クライアントへの送信抽象である。
type SocketSession interface {
	SendJSON(v interface{}) error
}

// SocketHub は Socket Mode のチケット・接続・ack を管理するポートである。
type SocketHub interface {
	IssueTicket(bot domain.BotIdentity) string
	ConsumeTicket(ticket string) (domain.BotIdentity, bool)
	RegisterSocket(bot domain.BotIdentity, sess SocketSession) (uint64, func(), error)
	HandleAck(raw []byte) (string, bool)
	IsBotOnline(botUserID string) bool
	IsAnyBotOnline() bool
}

// BotTokenVerifier は bot からの認証トークン (JWT-SVID) を検証し、呼び出し元の SPIFFE ID (sub) を返すポートである。
type BotTokenVerifier interface {
	Verify(ctx context.Context, token string) (sub string, err error)
}
