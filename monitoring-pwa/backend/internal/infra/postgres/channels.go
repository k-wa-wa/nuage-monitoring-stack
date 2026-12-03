package postgres

import (
	"database/sql"
	"errors"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

// EnsureUserChannels は宣言された人間ユーザー × 登録済み bot ごとに DM チャンネルを作成する（bot 0 件時は作成しない）。
func (db *DB) EnsureUserChannels(users []domain.User, bots []domain.BotIdentity) error {
	if len(bots) == 0 {
		return nil
	}
	now := time.Now()
	for _, u := range users {
		for _, bot := range bots {
			ch := domain.DMChannelForUserAndBot(u, bot, now)
			if _, err := db.conn.Exec(
				`INSERT INTO channels (id, name, is_channel, is_im, dm_user_id, dm_bot_user_id, topic, purpose, created_at)
				 VALUES ($1, $2, FALSE, TRUE, $3, $4, $5, $6, $7)
				 ON CONFLICT (id) DO UPDATE SET
					name = EXCLUDED.name,
					dm_user_id = EXCLUDED.dm_user_id,
					dm_bot_user_id = EXCLUDED.dm_bot_user_id,
					topic = EXCLUDED.topic,
					purpose = EXCLUDED.purpose`,
				ch.ID, ch.Name, ch.DMUserID, ch.DMBotUserID, ch.Topic, ch.Purpose, ch.CreatedAt,
			); err != nil {
				return err
			}
		}
	}
	return nil
}

func scanChannel(row interface {
	Scan(dest ...interface{}) error
}) (*domain.Channel, error) {
	var ch domain.Channel
	if err := row.Scan(&ch.ID, &ch.Name, &ch.IsChannel, &ch.IsIM, &ch.DMUserID, &ch.DMBotUserID, &ch.Topic, &ch.Purpose, &ch.CreatedAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, usecase.ErrNotFound
		}
		return nil, err
	}
	return &ch, nil
}

// GetChannelByID は指定 ID のチャンネルを取得する。
func (db *DB) GetChannelByID(id string) (*domain.Channel, error) {
	row := db.conn.QueryRow(
		`SELECT id, name, is_channel, is_im, dm_user_id, dm_bot_user_id, topic, purpose, created_at
		 FROM channels WHERE id = $1`,
		id,
	)
	return scanChannel(row)
}

// GetChannelByIDOrName はチャンネル ID またはチャンネル名からチャンネルを取得する。
func (db *DB) GetChannelByIDOrName(idOrName string) (*domain.Channel, error) {
	row := db.conn.QueryRow(
		`SELECT id, name, is_channel, is_im, dm_user_id, dm_bot_user_id, topic, purpose, created_at
		 FROM channels
		 WHERE id = $1 OR LOWER(name) = LOWER($1)
		 ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END
		 LIMIT 1`,
		idOrName,
	)
	return scanChannel(row)
}

// ListChannelsForUser は指定ユーザーがアクセス可能なチャンネル一覧と未読数・通知設定を取得する。
func (db *DB) ListChannelsForUser(userID string) ([]domain.Channel, error) {
	rows, err := db.conn.Query(
		`SELECT c.id, c.name, c.is_channel, c.is_im, c.dm_user_id, c.dm_bot_user_id, c.topic, c.purpose, c.created_at,
		        COALESCE(r.last_read_ts, '') AS last_read_ts,
		        COALESCE((SELECT MAX(m.ts) FROM messages m WHERE m.channel_id = c.id), '') AS latest_ts,
		        (SELECT COUNT(*) FROM messages m
		         WHERE m.channel_id = c.id
		           AND m.user_id != $1
		           AND m.ts > COALESCE(r.last_read_ts, '')) AS unread_count,
		        COALESCE(s.mode, 'normal') AS notification_mode
		 FROM channels c
		 LEFT JOIN channel_reads r ON r.channel_id = c.id AND r.user_id = $1
		 LEFT JOIN channel_notification_settings s ON s.channel_id = c.id AND s.user_id = $1
		 WHERE c.is_channel = TRUE OR c.dm_user_id = $1
		 ORDER BY c.is_im ASC, c.id ASC`,
		userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var channels []domain.Channel
	for rows.Next() {
		var ch domain.Channel
		if err := rows.Scan(
			&ch.ID, &ch.Name, &ch.IsChannel, &ch.IsIM, &ch.DMUserID, &ch.DMBotUserID, &ch.Topic, &ch.Purpose, &ch.CreatedAt,
			&ch.LastReadTS, &ch.LatestTS, &ch.UnreadCount, &ch.NotificationMode,
		); err != nil {
			return nil, err
		}
		channels = append(channels, ch)
	}
	return channels, rows.Err()
}

// ListAllChannels は Slack API (`conversations.list`) 向けにチャンネル一覧を取得する。
func (db *DB) ListAllChannels(includePublic, includeIM bool) ([]domain.Channel, error) {
	rows, err := db.conn.Query(
		`SELECT id, name, is_channel, is_im, dm_user_id, dm_bot_user_id, topic, purpose, created_at
		 FROM channels
		 ORDER BY is_im ASC, id ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var channels []domain.Channel
	for rows.Next() {
		var ch domain.Channel
		if err := rows.Scan(&ch.ID, &ch.Name, &ch.IsChannel, &ch.IsIM, &ch.DMUserID, &ch.DMBotUserID, &ch.Topic, &ch.Purpose, &ch.CreatedAt); err != nil {
			return nil, err
		}
		if (ch.IsChannel && includePublic) || (ch.IsIM && includeIM) {
			channels = append(channels, ch)
		}
	}
	return channels, rows.Err()
}
