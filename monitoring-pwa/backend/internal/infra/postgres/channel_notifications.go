package postgres

import (
	"database/sql"
	"errors"
	"fmt"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

// GetChannelNotificationMode は指定ユーザー・チャンネルの通知モードを返す。未設定の場合は normal を返す。
func (db *DB) GetChannelNotificationMode(userID, channelID string) (domain.ChannelNotificationMode, error) {
	var raw string
	err := db.conn.QueryRow(
		`SELECT mode FROM channel_notification_settings WHERE user_id = $1 AND channel_id = $2`,
		userID, channelID,
	).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.ChannelNotificationNormal, nil
	}
	if err != nil {
		return "", err
	}
	if mode, ok := domain.ParseChannelNotificationMode(raw); ok {
		return mode, nil
	}
	return "", fmt.Errorf("invalid stored channel notification mode %q", raw)
}

// SetChannelNotificationMode は指定ユーザー・チャンネルの通知モードを保存する。
func (db *DB) SetChannelNotificationMode(userID, channelID string, mode domain.ChannelNotificationMode) error {
	_, err := db.conn.Exec(
		`INSERT INTO channel_notification_settings (user_id, channel_id, mode, updated_at)
		 VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
		 ON CONFLICT (user_id, channel_id) DO UPDATE SET
			mode = EXCLUDED.mode,
			updated_at = EXCLUDED.updated_at`,
		userID, channelID, mode,
	)
	return err
}

// ListChannelNotificationModesByChannel は指定チャンネルについて設定済みユーザーごとの通知モードを返す。
func (db *DB) ListChannelNotificationModesByChannel(channelID string) (map[string]domain.ChannelNotificationMode, error) {
	rows, err := db.conn.Query(
		`SELECT user_id, mode FROM channel_notification_settings WHERE channel_id = $1`,
		channelID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	modes := make(map[string]domain.ChannelNotificationMode)
	for rows.Next() {
		var userID, raw string
		if err := rows.Scan(&userID, &raw); err != nil {
			return nil, err
		}
		mode, ok := domain.ParseChannelNotificationMode(raw)
		if !ok {
			return nil, fmt.Errorf("invalid stored channel notification mode %q", raw)
		}
		modes[userID] = mode
	}
	return modes, rows.Err()
}
