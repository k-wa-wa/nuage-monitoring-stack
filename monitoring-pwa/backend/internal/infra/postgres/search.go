package postgres

import (
	"fmt"
	"strings"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

// SearchMessages はユーザーが閲覧可能なチャンネル内をキーワード検索する。
func (db *DB) SearchMessages(query, channelID, userID string, limit int) ([]domain.SearchResult, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(strings.TrimSpace(query))
	pattern := "%" + escaped + "%"

	conds := []string{
		"(c.is_channel = TRUE OR c.dm_user_id = $1)",
		`(m.text ILIKE $2 ESCAPE '\' OR m.username ILIKE $2 ESCAPE '\' OR m.details ILIKE $2 ESCAPE '\')`,
	}
	args := []interface{}{userID, pattern}
	if channelID != "" {
		args = append(args, channelID)
		conds = append(conds, fmt.Sprintf("m.channel_id = $%d", len(args)))
	}
	args = append(args, limit)
	limitPlaceholder := fmt.Sprintf("$%d", len(args))

	sqlQuery := `SELECT c.id, c.name, c.is_im, c.dm_bot_user_id, ` + messageSelectCols + `
		FROM messages m
		JOIN channels c ON c.id = m.channel_id
		WHERE ` + strings.Join(conds, " AND ") + `
		ORDER BY m.ts DESC
		LIMIT ` + limitPlaceholder

	rows, err := db.conn.Query(sqlQuery, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var results []domain.SearchResult
	for rows.Next() {
		var chID, chName, dmBotUserID string
		var isIM bool
		m, err := scanMessageWithPrefix(rows, &chID, &chName, &isIM, &dmBotUserID)
		if err != nil {
			return nil, err
		}
		results = append(results, domain.SearchResult{
			ChannelID:   chID,
			ChannelName: chName,
			IsIM:        isIM,
			DMBotUserID: dmBotUserID,
			Message:     m,
		})
	}
	return results, rows.Err()
}
