package postgres

import (
	"database/sql"
	"errors"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

// GetAlertState は fingerprint の状態を返す。一度も見たことが無ければ nil を返す。
func (db *DB) GetAlertState(fingerprint string) (*domain.AlertState, error) {
	var st domain.AlertState
	err := db.conn.QueryRow(
		`SELECT fingerprint, alertname, open_thread_ts, updated_at FROM alerts WHERE fingerprint = $1`,
		fingerprint,
	).Scan(&st.Fingerprint, &st.Alertname, &st.OpenThreadTS, &st.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &st, nil
}

// SetAlertOpenThread は fingerprint の発生中のスレッドを記録する。threadTS を空にすると「発生中ではない」になる。
func (db *DB) SetAlertOpenThread(fingerprint, alertname, threadTS string) error {
	_, err := db.conn.Exec(
		`INSERT INTO alerts (fingerprint, alertname, open_thread_ts, updated_at)
		 VALUES ($1, $2, $3, $4)
		 ON CONFLICT (fingerprint) DO UPDATE SET
			alertname = EXCLUDED.alertname,
			open_thread_ts = EXCLUDED.open_thread_ts,
			updated_at = EXCLUDED.updated_at`,
		fingerprint, alertname, threadTS, time.Now(),
	)
	return err
}

// ListOpenAlerts は発生中のスレッドを持つアラートを返す (Alertmanager との突き合わせに使う)。
func (db *DB) ListOpenAlerts() ([]domain.AlertState, error) {
	rows, err := db.conn.Query(
		`SELECT fingerprint, alertname, open_thread_ts, updated_at FROM alerts WHERE open_thread_ts != '' ORDER BY fingerprint`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.AlertState
	for rows.Next() {
		var st domain.AlertState
		if err := rows.Scan(&st.Fingerprint, &st.Alertname, &st.OpenThreadTS, &st.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

// ListAlerts はアラートスレッドの親メッセージを新しい順に返す。beforeTS より古いものだけを返す。
func (db *DB) ListAlerts(filter domain.AlertFilter, beforeTS string, limit int) ([]domain.AlertItem, bool, error) {
	conds := []string{"m.source_kind = 'alert'"}
	switch filter {
	case domain.AlertFiring:
		conds = append(conds, "m.alert_status = 'firing'")
	case domain.AlertResolved:
		conds = append(conds, "m.alert_status = 'resolved'")
	}
	rows, hasMore, err := db.listThreadRoots(conds, nil, beforeTS, limit)
	if err != nil {
		return nil, false, err
	}
	items := make([]domain.AlertItem, len(rows))
	for i, r := range rows {
		items[i] = domain.AlertItem{
			ChannelID:   r.ChannelID,
			ChannelName: r.ChannelName,
			Message:     r.Message,
		}
	}
	return items, hasMore, nil
}

// CountFiringAlerts は発生中のアラート (スレッドの親メッセージ) の数を返す。
func (db *DB) CountFiringAlerts() (int, error) {
	var n int
	err := db.conn.QueryRow(
		`SELECT COUNT(*) FROM messages WHERE thread_ts = '' AND source_kind = 'alert' AND alert_status = 'firing'`,
	).Scan(&n)
	return n, err
}
