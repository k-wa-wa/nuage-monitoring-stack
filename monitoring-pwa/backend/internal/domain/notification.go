package domain

import (
	"fmt"
	"net/url"
)

// Notification は外部 Webhook（チャンネル指定 Webhook・Keel 等）からの通知 1 件である。
type Notification struct {
	Channel    string // 送信先のチャンネル ID またはチャンネル名
	Username   string
	Text       string
	Blocks     string
	PushTitle  string // 省略時は送信元・チャンネルに応じた見出しを使う
	PushBody   string // 省略時は Text から装飾記号を除いた本文を使う
	Title      string // 非推奨の旧形式 (過渡期サポート・将来廃止予定)
	Body       string // 非推奨の旧形式 (過渡期サポート・将来廃止予定)
	Level      string
	Details    string
	URL        string // 通知の対象 (Push を押した時に直接開くこともある)
	DirectOpen bool
}

// NotificationItem は通知一覧の 1 件 (通知スレッドの親メッセージ) である。
type NotificationItem struct {
	ChannelID   string
	ChannelName string
	Message     Message
}

// PushNotification は Web Push で端末へ送る通知内容である。
type PushNotification struct {
	Title      string
	Body       string
	URL        string
	TargetURL  string
	DirectOpen bool
	Level      string
	Tag        string
	Silent     bool
}

// ThreadURL は Push 通知から開くスレッドの URL (画面側でタブの中のパスへ移す)。
func ThreadURL(channelID, ts string) string {
	return fmt.Sprintf("/channels/%s/threads/%s", url.PathEscape(channelID), url.PathEscape(ts))
}

// ChannelURL は Push 通知から開くチャンネルの URL を返す。
func ChannelURL(channelID string) string {
	return fmt.Sprintf("/channels/%s", url.PathEscape(channelID))
}
