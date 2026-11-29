package postgres

import (
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

// ListNotifications は通知スレッドの親メッセージを新しい順に返す。beforeTS より古いものだけを返す。
func (db *DB) ListNotifications(beforeTS string, limit int) ([]domain.NotificationItem, bool, error) {
	rows, hasMore, err := db.listThreadRoots([]string{"m.source_kind = 'notification'"}, nil, beforeTS, limit)
	if err != nil {
		return nil, false, err
	}
	items := make([]domain.NotificationItem, len(rows))
	for i, r := range rows {
		items[i] = domain.NotificationItem{
			ChannelID:   r.ChannelID,
			ChannelName: r.ChannelName,
			Message:     r.Message,
		}
	}
	return items, hasMore, nil
}
