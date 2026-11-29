package domain

import "strings"

// BotIdentity は SPIFFE 認証で特定された Slack App (bot) の識別情報を表す。
type BotIdentity struct {
	AppID       string
	Sub         string
	UserID      string
	BotID       string
	Name        string
	DisplayName string
}

// EffectiveDisplayName は表示名（未設定時は Name）を返す。
func (b BotIdentity) EffectiveDisplayName() string {
	if d := strings.TrimSpace(b.DisplayName); d != "" {
		return d
	}
	return b.Name
}
