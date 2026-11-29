package sqlite

import (
	"database/sql"
	"errors"
	"fmt"

	"github.com/golang-migrate/migrate/v4/database"
	migratesqlite "github.com/golang-migrate/migrate/v4/database/sqlite"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/dbmigrate"
)

const (
	migrationsTable = dbmigrate.MigrationsTable
	schemaVersion   = dbmigrate.SchemaVersion
)

// legacySchemaVersion は golang-migrate 導入直前の旧 schema_migrations における版番号である。
const legacySchemaVersion = 3

func init() {
	dbmigrate.RegisterDialect("sqlite", sqliteDialect{})
}

type sqliteDialect struct{}

func (sqliteDialect) Name() string {
	return "sqlite"
}

func (sqliteDialect) Open(target string) (*sql.DB, error) {
	return openSQLiteConn(target)
}

func (sqliteDialect) TableExists(conn *sql.DB, table string) (bool, error) {
	return tableExistsConn(conn, table)
}

func (sqliteDialect) PreMigrate(conn *sql.DB) error {
	return checkLegacySchemaBeforeMigrate(conn)
}

func (sqliteDialect) NewDatabaseDriver(conn *sql.DB, table string) (database.Driver, error) {
	return migratesqlite.WithInstance(conn, &migratesqlite.Config{
		MigrationsTable: table,
	})
}

func openSQLiteConn(path string) (*sql.DB, error) {
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}

	if err := conn.Ping(); err != nil {
		conn.Close()
		return nil, err
	}

	// SQLite の同時書き込みによる SQLITE_BUSY を防ぐ
	// （Postgres へ移すときはこの PRAGMA / MaxOpenConns(1) 制約を外す）
	conn.SetMaxOpenConns(1)
	if _, err := conn.Exec(`PRAGMA busy_timeout = 5000;`); err != nil {
		conn.Close()
		return nil, err
	}

	return conn, nil
}

func tableExistsConn(conn *sql.DB, name string) (bool, error) {
	var n int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?`, name).Scan(&n); err != nil {
		return false, err
	}
	return n > 0, nil
}

func columnExistsConn(conn *sql.DB, table, column string) (bool, error) {
	rows, err := conn.Query(fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return false, err
	}
	defer rows.Close()

	for rows.Next() {
		var cid int
		var name, typeStr string
		var notnull int
		var dfltVal interface{}
		var pk int
		if err := rows.Scan(&cid, &name, &typeStr, &notnull, &dfltVal, &pk); err != nil {
			return false, err
		}
		if name == column {
			return true, nil
		}
	}
	return false, rows.Err()
}

// checkLegacySchemaBeforeMigrate は golang-migrate 未適用の DB に対して、
// 移行可能な v3 スキーマまたは空 DB であることを検証する。
// v2 以前の古い DB を誤って上書き・破損しないよう、対象外の形はエラーで停止する。
func checkLegacySchemaBeforeMigrate(conn *sql.DB) error {
	hasMigrateVersions, err := tableExistsConn(conn, dbmigrate.MigrationsTable)
	if err != nil {
		return err
	}
	if hasMigrateVersions {
		var count int
		if err := conn.QueryRow(fmt.Sprintf(`SELECT COUNT(*) FROM %s`, dbmigrate.MigrationsTable)).Scan(&count); err != nil {
			return err
		}
		if count > 0 {
			return nil
		}
	}

	hasLegacyMigrations, err := tableExistsConn(conn, "schema_migrations")
	if err != nil {
		return err
	}
	if hasLegacyMigrations {
		var ver int
		if err := conn.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&ver); err != nil {
			return err
		}
		if ver != legacySchemaVersion {
			return fmt.Errorf("legacy schema_migrations has unsupported version %d (expected %d); refusing to migrate automatically to avoid data loss", ver, legacySchemaVersion)
		}
		return nil
	}

	// schema_migrations テーブルが無い場合でも、v1/v2 相当のテーブルがあれば拒否する。
	hasNotifications, err := tableExistsConn(conn, "notifications")
	if err != nil {
		return err
	}
	if hasNotifications {
		return errors.New("legacy notifications table exists without schema_migrations v3; refusing to migrate automatically to avoid data loss")
	}

	hasSubscriptions, err := tableExistsConn(conn, "subscriptions")
	if err != nil {
		return err
	}
	if hasSubscriptions {
		hasUserID, err := columnExistsConn(conn, "subscriptions", "user_id")
		if err != nil {
			return err
		}
		if !hasUserID {
			return errors.New("legacy subscriptions table is missing user_id column; refusing to migrate automatically to avoid data loss")
		}
	}

	hasAlerts, err := tableExistsConn(conn, "alerts")
	if err != nil {
		return err
	}
	if hasAlerts {
		hasOpenThreadTS, err := columnExistsConn(conn, "alerts", "open_thread_ts")
		if err != nil {
			return err
		}
		if !hasOpenThreadTS {
			return errors.New("legacy alerts table is missing open_thread_ts column; refusing to migrate automatically to avoid data loss")
		}
	}

	return nil
}

// MigrateUp は埋め込み済みの SQL マイグレーションを最新版まで適用する。
func MigrateUp(path string) error {
	return dbmigrate.Up(path)
}

// MigrateDown は適用済みのマイグレーションをすべて取り消す（テスト・検証用）。
func MigrateDown(path string) error {
	return dbmigrate.Down(path)
}

// MigrateVersion は現在のマイグレーション版と dirty 状態を返す。
func MigrateVersion(path string) (uint, bool, error) {
	return dbmigrate.Version(path)
}
