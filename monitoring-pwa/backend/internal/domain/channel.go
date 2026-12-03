package domain

import (
	"fmt"
	"strings"
	"time"
)

const (
	ChannelAlertmanager = "C01ALERTMGR"
	ChannelArgoCD       = "C02ARGOCD"
	ChannelKeel         = "C03KEEL"
	ChannelGeneral      = "C05GENERAL"
)

// ChannelNotificationMode はユーザーごとのチャンネルプッシュ通知設定を表す。
type ChannelNotificationMode string

const (
	ChannelNotificationNormal ChannelNotificationMode = "normal"
	ChannelNotificationSilent ChannelNotificationMode = "silent"
	ChannelNotificationOff    ChannelNotificationMode = "off"
)

// ParseChannelNotificationMode は文字列を ChannelNotificationMode へ検証付きで変換する。
func ParseChannelNotificationMode(raw string) (ChannelNotificationMode, bool) {
	switch ChannelNotificationMode(raw) {
	case ChannelNotificationNormal, ChannelNotificationSilent, ChannelNotificationOff:
		return ChannelNotificationMode(raw), true
	default:
		return "", false
	}
}

// Channel はチャットチャンネルまたは DM を表す。
type Channel struct {
	ID               string
	Name             string
	IsChannel        bool
	IsIM             bool
	DMUserID         string
	DMBotUserID      string
	Topic            string
	Purpose          string
	CreatedAt        time.Time
	UnreadCount      int
	LastReadTS       string
	LatestTS         string
	NotificationMode ChannelNotificationMode
}

// ChannelType は Slack 互換のチャンネル種別文字列を返す。
func (c Channel) ChannelType() string {
	if c.IsIM {
		return "im"
	}
	return "channel"
}

// DMChannelID は人間ユーザー ID と bot ユーザー ID から一意な DM チャンネル ID (D…) を決定的に生成する。
func DMChannelID(userID, botUserID string) string {
	trimmed := strings.TrimPrefix(userID, "U")
	return "D" + trimmed + "-" + botUserID
}

// DefaultChannels は初期構築時に用意する既定のパブリックチャンネル一覧を返す。
// DB への初期投入は internal/infra/dbmigrate/migrations/001_initial_schema.up.sql で行うため、
// チャンネルを追加・変更する場合はここだけを変えず、新しいマイグレーション SQL を追加する。
func DefaultChannels(now time.Time) []Channel {
	return []Channel{
		{ID: ChannelAlertmanager, Name: "alertmanager", IsChannel: true, Topic: "Alertmanager アラート", Purpose: "Prometheus / Alertmanager の発報と解決スレッド", CreatedAt: now},
		{ID: ChannelArgoCD, Name: "argocd", IsChannel: true, Topic: "Argo CD 同期通知", Purpose: "Argo CD アプリケーション同期イベント", CreatedAt: now},
		{ID: ChannelKeel, Name: "keel", IsChannel: true, Topic: "Keel 更新通知", Purpose: "Keel コンテナイメージ自動更新イベント", CreatedAt: now},
		{ID: ChannelGeneral, Name: "general", IsChannel: true, Topic: "一般チャット", Purpose: "Bot との会話や運用メモ", CreatedAt: now},
	}
}

// DMChannelForUserAndBot は人間ユーザーと bot の組に対応する DM チャンネル定義を返す。
func DMChannelForUserAndBot(u User, bot BotIdentity, now time.Time) Channel {
	botDisp := bot.EffectiveDisplayName()
	topic := fmt.Sprintf("%s と %s のダイレクトメッセージ", u.DisplayName, botDisp)
	return Channel{
		ID:          DMChannelID(u.ID, bot.UserID),
		Name:        fmt.Sprintf("dm-%s-%s", u.EffectiveName(), strings.ToLower(bot.Name)),
		IsChannel:   false,
		IsIM:        true,
		DMUserID:    u.ID,
		DMBotUserID: bot.UserID,
		Topic:       topic,
		Purpose:     topic,
		CreatedAt:   now,
	}
}
