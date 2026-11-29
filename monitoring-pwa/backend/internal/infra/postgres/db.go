package postgres

import (
	"database/sql"

	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/dbmigrate"
)

// DB は Postgres データベースへの接続を管理し、永続化リポジトリを実装する。
type DB struct {
	conn *sql.DB
}

// InitDB は指定された DSN の Postgres データベースを開き、スキーマの版を検証して DB 構造体を返す。
// スキーマのマイグレーション自体は行わない（事前に MigrateUp または `server migrate up` を実行する前提）。
func InitDB(dsn string) (*DB, error) {
	conn, err := dbmigrate.OpenConn(dsn)
	if err != nil {
		return nil, err
	}

	if err := dbmigrate.VerifyConnectionVersion(conn); err != nil {
		conn.Close()
		return nil, err
	}

	return &DB{conn: conn}, nil
}

// Close はデータベース接続を閉じる。
func (db *DB) Close() error {
	return db.conn.Close()
}

// MigrateUp は埋め込み済みの SQL マイグレーションを最新版まで適用する。
func MigrateUp(dsn string) error {
	return dbmigrate.Up(dsn)
}

// MigrateDown は適用済みのマイグレーションをすべて取り消す（テスト・検証用）。
func MigrateDown(dsn string) error {
	return dbmigrate.Down(dsn)
}

// MigrateVersion は現在のマイグレーション版と dirty 状態を返す。
func MigrateVersion(dsn string) (uint, bool, error) {
	return dbmigrate.Version(dsn)
}
