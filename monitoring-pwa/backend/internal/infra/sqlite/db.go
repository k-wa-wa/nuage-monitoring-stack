package sqlite

import (
	"database/sql"
	"fmt"

	_ "modernc.org/sqlite"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/dbmigrate"
)

// DB は SQLite データベースへの接続を管理し、永続化リポジトリを実装する。
type DB struct {
	conn *sql.DB
}

// InitDB は指定されたパスの SQLite データベースを開き、スキーマの版と書き込み可否を検証して DB 構造体を返す。
// スキーマのマイグレーション自体は行わない（事前に MigrateUp または `server migrate up` を実行する前提）。
func InitDB(path string) (*DB, error) {
	conn, err := openSQLiteConn(path)
	if err != nil {
		return nil, err
	}

	if err := dbmigrate.VerifyConnectionVersion(conn, sqliteDialect{}); err != nil {
		conn.Close()
		return nil, err
	}

	db := &DB{conn: conn}
	if err := db.checkWritable(); err != nil {
		conn.Close()
		return nil, fmt.Errorf("database is not writable: %w", err)
	}

	return db, nil
}

// Close はデータベース接続を閉じる。
func (db *DB) Close() error {
	return db.conn.Close()
}

// checkWritable はデータベースが書き込み可能であるかを検査する。
// SQLite が読み取り専用モードで開かれた場合にサイレントに起動して後続の更新が失敗するのを防ぐ。
func (db *DB) checkWritable() error {
	tx, err := db.conn.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// 実際に書き込みを行って物理ファイルへの書き込み権限を検証する。
	if _, err := tx.Exec(`
		CREATE TABLE IF NOT EXISTS _permission_check (id INTEGER PRIMARY KEY);
		INSERT OR REPLACE INTO _permission_check (id) VALUES (1);
		DELETE FROM _permission_check WHERE id = 1;
	`); err != nil {
		return err
	}

	return tx.Commit()
}
