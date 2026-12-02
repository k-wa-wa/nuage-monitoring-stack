package postgres

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

const createMessageMaxAttempts = 16

// nowFunc は ts を振る時刻である (テストで差し替える)。
var nowFunc = time.Now

// formatTS は µs の時刻を Slack の ts の形 ("1700000000.000100") にする。
func formatTS(unixMicro int64) string {
	return fmt.Sprintf("%010d.%06d", unixMicro/1_000_000, unixMicro%1_000_000)
}

// isUniqueViolation は Postgres の一意制約違反 (SQLSTATE 23505) かを判定する。
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// CreateMessage は新規メッセージを保存し、振った ts を持つ Message を返す。
//
// ts は Slack と同じく実際の時刻 "秒.マイクロ秒" で振る。同じチャンネルで同じ ts が既にあれば
// (同じ µs に書き込まれた、別の Pod が先に書いた等) 1µs ずらして書き直す。
// プロセスのメモリにも DB の連番にも頼らないので、Pod が増えても DB を替えても同じ作りで動く。
func (db *DB) CreateMessage(p domain.CreateMessageParams) (*domain.Message, error) {
	now := nowFunc()
	ts := now.UnixMicro()
	for attempt := 0; attempt < createMessageMaxAttempts; attempt++ {
		tsStr := formatTS(ts)
		var id int64
		err := db.conn.QueryRow(
			`INSERT INTO messages (
				channel_id, ts, thread_ts, user_id, bot_id, username, text, blocks, level,
				source_kind, details, url, alert_status, fired_at, resolved_at, created_at, updated_at
			) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
			RETURNING id`,
			p.ChannelID, tsStr, p.ThreadTS, p.UserID, p.BotID, p.Username, p.Text, p.Blocks, p.Level,
			p.SourceKind, p.Details, p.URL, p.AlertStatus, p.FiredAt, p.ResolvedAt, now, now,
		).Scan(&id)
		if err != nil {
			if isUniqueViolation(err) {
				ts++
				continue
			}
			return nil, err
		}
		return db.GetMessageByID(id)
	}
	return nil, fmt.Errorf("could not allocate a unique ts in channel %s after %d attempts", p.ChannelID, createMessageMaxAttempts)
}

// UpdateMessage は既存メッセージの本文・Blocks を更新する。
func (db *DB) UpdateMessage(channelID, ts, text, blocks string) (*domain.Message, error) {
	now := time.Now()
	res, err := db.conn.Exec(
		`UPDATE messages SET text = $1, blocks = $2, updated_at = $3 WHERE channel_id = $4 AND ts = $5`,
		text, blocks, now, channelID, ts,
	)
	if err != nil {
		return nil, err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return nil, usecase.ErrNotFound
	}
	return db.GetMessageByTS(channelID, ts)
}

// UpdateAlertRoot はアラートのスレッドの親メッセージの状態を更新する。
func (db *DB) UpdateAlertRoot(channelID, ts string, u domain.AlertRootUpdate) (*domain.Message, error) {
	res, err := db.conn.Exec(
		`UPDATE messages
		 SET alert_status = $1, level = $2, resolved_at = $3,
		     details = COALESCE(NULLIF($4, ''), details),
		     url = COALESCE(NULLIF($5, ''), url),
		     updated_at = $6
		 WHERE channel_id = $7 AND ts = $8 AND thread_ts = ''`,
		u.Status, u.Level, u.ResolvedAt,
		u.Details, u.URL,
		time.Now(), channelID, ts,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, usecase.ErrNotFound
	}
	return db.GetMessageByTS(channelID, ts)
}

const messageSelectCols = `
	m.id, m.channel_id, m.ts, m.thread_ts, m.user_id, m.bot_id, m.username, m.text, m.blocks, m.level,
	m.source_kind, m.details, m.url, m.alert_status, m.fired_at, m.resolved_at,
	(SELECT COUNT(*) FROM messages r WHERE r.channel_id = m.channel_id AND r.thread_ts = m.ts) AS reply_count,
	COALESCE((SELECT MAX(r.ts) FROM messages r WHERE r.channel_id = m.channel_id AND r.thread_ts = m.ts), '') AS latest_reply,
	COALESCE((
		SELECT json_agg(json_build_object('name', g.name, 'users', g.users) ORDER BY g.first_id)
		FROM (
			SELECT x.name, json_agg(x.user_id ORDER BY x.id) AS users, MIN(x.id) AS first_id
			FROM message_reactions x WHERE x.message_id = m.id GROUP BY x.name
		) g
	), '[]')::text AS reactions,
	m.created_at, m.updated_at`

// GetMessageByID は内部 ID からメッセージを取得する。
func (db *DB) GetMessageByID(id int64) (*domain.Message, error) {
	row := db.conn.QueryRow(`SELECT `+messageSelectCols+` FROM messages m WHERE m.id = $1`, id)
	msg, err := scanMessage(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, usecase.ErrNotFound
		}
		return nil, err
	}
	return &msg, nil
}

// GetMessageByTS は (channel_id, ts) からメッセージを取得する。
func (db *DB) GetMessageByTS(channelID, ts string) (*domain.Message, error) {
	row := db.conn.QueryRow(
		`SELECT `+messageSelectCols+` FROM messages m WHERE m.channel_id = $1 AND m.ts = $2`,
		channelID, ts,
	)
	msg, err := scanMessage(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, usecase.ErrNotFound
		}
		return nil, err
	}
	return &msg, nil
}

// ListChannelMessagesDesc はチャンネルのルートメッセージを新しい順（Slack API 準拠）で返す。
func (db *DB) ListChannelMessagesDesc(channelID, oldest, latest string, inclusive bool, limit int) ([]domain.Message, bool, error) {
	if limit <= 0 {
		limit = 50
	}
	conds := []string{"m.channel_id = $1", "m.thread_ts = ''"}
	args := []interface{}{channelID}
	if oldest != "" {
		op := ">"
		if inclusive {
			op = ">="
		}
		args = append(args, oldest)
		conds = append(conds, fmt.Sprintf("m.ts %s $%d", op, len(args)))
	}
	if latest != "" {
		op := "<"
		if inclusive {
			op = "<="
		}
		args = append(args, latest)
		conds = append(conds, fmt.Sprintf("m.ts %s $%d", op, len(args)))
	}
	args = append(args, limit+1)
	limitPlaceholder := fmt.Sprintf("$%d", len(args))

	query := `SELECT ` + messageSelectCols + ` FROM messages m WHERE ` + strings.Join(conds, " AND ") + ` ORDER BY m.ts DESC LIMIT ` + limitPlaceholder
	rows, err := db.conn.Query(query, args...)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()

	var msgs []domain.Message
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, false, err
		}
		msgs = append(msgs, m)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}

	hasMore := false
	if len(msgs) > limit {
		hasMore = true
		msgs = msgs[:limit]
	}
	return msgs, hasMore, nil
}

// ListChannelMessagesAsc はチャット UI 向けに古い→新しい順でルートメッセージを返す。
func (db *DB) ListChannelMessagesAsc(channelID, beforeTS string, limit int) ([]domain.Message, bool, error) {
	msgsDesc, hasMore, err := db.ListChannelMessagesDesc(channelID, "", beforeTS, false, limit)
	if err != nil {
		return nil, false, err
	}
	for i, j := 0, len(msgsDesc)-1; i < j; i, j = i+1, j-1 {
		msgsDesc[i], msgsDesc[j] = msgsDesc[j], msgsDesc[i]
	}
	return msgsDesc, hasMore, nil
}

// GetThreadMessages は親メッセージと返信一覧（古い順）を返す。
func (db *DB) GetThreadMessages(channelID, parentTS string) (*domain.Message, []domain.Message, error) {
	parent, err := db.GetMessageByTS(channelID, parentTS)
	if err != nil {
		return nil, nil, err
	}

	rows, err := db.conn.Query(
		`SELECT `+messageSelectCols+`
		 FROM messages m
		 WHERE m.channel_id = $1 AND m.thread_ts = $2
		 ORDER BY m.ts ASC`,
		channelID, parentTS,
	)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	var replies []domain.Message
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, nil, err
		}
		replies = append(replies, m)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	return parent, replies, nil
}

type rowScanner interface {
	Scan(dest ...interface{}) error
}

func scanMessage(s rowScanner) (domain.Message, error) {
	return scanMessageWithPrefix(s)
}

// scanMessageWithPrefix は、messageSelectCols の前に並べた列 (prefix) も一緒に読む。
func scanMessageWithPrefix(s rowScanner, prefix ...interface{}) (domain.Message, error) {
	var m domain.Message
	var firedAtVal, resolvedAtVal sql.NullTime
	var reactionsJSON string

	dest := append(prefix,
		&m.ID, &m.ChannelID, &m.TS, &m.ThreadTS, &m.UserID, &m.BotID, &m.Username, &m.Text,
		&m.Blocks, &m.Level, &m.SourceKind, &m.Details, &m.URL, &m.AlertStatus,
		&firedAtVal, &resolvedAtVal, &m.ReplyCount, &m.LatestReply, &reactionsJSON, &m.CreatedAt, &m.UpdatedAt,
	)
	if err := s.Scan(dest...); err != nil {
		return domain.Message{}, err
	}
	reactions, err := decodeReactions(reactionsJSON)
	if err != nil {
		return domain.Message{}, err
	}
	m.Reactions = reactions
	if firedAtVal.Valid {
		m.FiredAt = &firedAtVal.Time
	}
	if resolvedAtVal.Valid {
		m.ResolvedAt = &resolvedAtVal.Time
	}
	return m, nil
}

// decodeReactions は messageSelectCols の reactions 列 (JSON 配列) を読む。リアクションが無ければ nil を返す。
func decodeReactions(raw string) ([]domain.Reaction, error) {
	var rows []struct {
		Name  string   `json:"name"`
		Users []string `json:"users"`
	}
	if err := json.Unmarshal([]byte(raw), &rows); err != nil {
		return nil, fmt.Errorf("decode reactions: %w", err)
	}
	if len(rows) == 0 {
		return nil, nil
	}
	out := make([]domain.Reaction, 0, len(rows))
	for _, r := range rows {
		out = append(out, domain.Reaction{Name: r.Name, Users: r.Users, Count: len(r.Users)})
	}
	return out, nil
}

// AddReaction は (channelID, ts) のメッセージに userID のリアクション name を付ける。
// メッセージが無ければ usecase.ErrNotFound、同じリアクションが既にあれば usecase.ErrAlreadyReacted を返す。
func (db *DB) AddReaction(channelID, ts, userID, name string) error {
	res, err := db.conn.Exec(
		`INSERT INTO message_reactions (message_id, user_id, name, created_at)
		 SELECT m.id, $3, $4, $5 FROM messages m WHERE m.channel_id = $1 AND m.ts = $2`,
		channelID, ts, userID, name, time.Now(),
	)
	if err != nil {
		if isUniqueViolation(err) {
			return usecase.ErrAlreadyReacted
		}
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return usecase.ErrNotFound
	}
	return nil
}

// RemoveReaction は (channelID, ts) のメッセージから userID のリアクション name を外す。
// メッセージが無ければ usecase.ErrNotFound、そのリアクションが無ければ usecase.ErrNoReaction を返す。
func (db *DB) RemoveReaction(channelID, ts, userID, name string) error {
	var removed, exists bool
	err := db.conn.QueryRow(
		`WITH target AS (
			SELECT m.id FROM messages m WHERE m.channel_id = $1 AND m.ts = $2
		), removed AS (
			DELETE FROM message_reactions x USING target
			WHERE x.message_id = target.id AND x.user_id = $3 AND x.name = $4
			RETURNING x.id
		)
		SELECT EXISTS (SELECT 1 FROM removed), EXISTS (SELECT 1 FROM target)`,
		channelID, ts, userID, name,
	).Scan(&removed, &exists)
	if err != nil {
		return err
	}
	switch {
	case !exists:
		return usecase.ErrNotFound
	case !removed:
		return usecase.ErrNoReaction
	}
	return nil
}

type threadRootRow struct {
	ChannelID   string
	ChannelName string
	Message     domain.Message
}

func (db *DB) listThreadRoots(conds []string, args []interface{}, beforeTS string, limit int) ([]threadRootRow, bool, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	fullConds := append([]string{"m.thread_ts = ''"}, conds...)
	fullArgs := append([]interface{}{}, args...)
	if beforeTS != "" {
		fullArgs = append(fullArgs, beforeTS)
		fullConds = append(fullConds, fmt.Sprintf("m.ts < $%d", len(fullArgs)))
	}
	fullArgs = append(fullArgs, limit+1)
	limitPlaceholder := fmt.Sprintf("$%d", len(fullArgs))

	rows, err := db.conn.Query(
		`SELECT c.name, `+messageSelectCols+`
		 FROM messages m JOIN channels c ON c.id = m.channel_id
		 WHERE `+strings.Join(fullConds, " AND ")+`
		 ORDER BY m.ts DESC LIMIT `+limitPlaceholder,
		fullArgs...,
	)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()

	var items []threadRootRow
	for rows.Next() {
		var name string
		m, err := scanMessageWithPrefix(rows, &name)
		if err != nil {
			return nil, false, err
		}
		items = append(items, threadRootRow{ChannelID: m.ChannelID, ChannelName: name, Message: m})
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	hasMore := len(items) > limit
	if hasMore {
		items = items[:limit]
	}
	return items, hasMore, nil
}
