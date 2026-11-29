package sqlite

import (
	"database/sql"
	"embed"
	"errors"
	"fmt"

	"github.com/golang-migrate/migrate/v4"
	migratesqlite "github.com/golang-migrate/migrate/v4/database/sqlite"
	"github.com/golang-migrate/migrate/v4/source"
	"github.com/golang-migrate/migrate/v4/source/iofs"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

// migrationsTable は golang-migrate が適用済みバージョンを記録する管理テーブル名である。
// 旧方式の schema_migrations（version, applied_at）と列構成が異なるため別名にしている。
const migrationsTable = "migrate_versions"

// schemaVersion はバイナリに埋め込まれたマイグレーション SQL の最新バージョンである。
// DB スキーマは golang-migrate の SQL ファイル（migrations/*.sql）で増分管理し、
// 版が上がっても既存データを破棄しない。起動時は DB の版がこの定数と一致するかだけを検証する。
const schemaVersion uint = 2

// legacySchemaVersion は golang-migrate 導入直前の旧 schema_migrations における版番号である。
const legacySchemaVersion = 3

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
	hasMigrateVersions, err := tableExistsConn(conn, migrationsTable)
	if err != nil {
		return err
	}
	if hasMigrateVersions {
		var count int
		if err := conn.QueryRow(fmt.Sprintf(`SELECT COUNT(*) FROM %s`, migrationsTable)).Scan(&count); err != nil {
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

func newMigrator(conn *sql.DB) (*migrate.Migrate, source.Driver, error) {
	srcDrv, err := iofs.New(migrationsFS, "migrations")
	if err != nil {
		return nil, nil, fmt.Errorf("failed to open embedded migrations: %w", err)
	}

	dbDrv, err := migratesqlite.WithInstance(conn, &migratesqlite.Config{
		MigrationsTable: migrationsTable,
	})
	if err != nil {
		_ = srcDrv.Close()
		return nil, nil, fmt.Errorf("failed to initialize sqlite migrate driver: %w", err)
	}

	m, err := migrate.NewWithInstance("iofs", srcDrv, "sqlite", dbDrv)
	if err != nil {
		_ = srcDrv.Close()
		return nil, nil, fmt.Errorf("failed to create migrate instance: %w", err)
	}

	return m, srcDrv, nil
}

// MigrateUp は埋め込み済みの SQL マイグレーションを最新版まで適用する。
// すでに最新版が適用済み（migrate.ErrNoChange）の場合は正常として nil を返す。
func MigrateUp(path string) error {
	conn, err := openSQLiteConn(path)
	if err != nil {
		return err
	}
	defer conn.Close()

	if err := checkLegacySchemaBeforeMigrate(conn); err != nil {
		return err
	}

	m, srcDrv, err := newMigrator(conn)
	if err != nil {
		return err
	}
	defer srcDrv.Close()

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return err
	}
	return nil
}

// MigrateDown は適用済みのマイグレーションをすべて取り消す（テスト・検証用）。
func MigrateDown(path string) error {
	conn, err := openSQLiteConn(path)
	if err != nil {
		return err
	}
	defer conn.Close()

	m, srcDrv, err := newMigrator(conn)
	if err != nil {
		return err
	}
	defer srcDrv.Close()

	if err := m.Down(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return err
	}
	return nil
}

// MigrateVersion は現在のマイグレーション版と dirty 状態を返す。
func MigrateVersion(path string) (uint, bool, error) {
	conn, err := openSQLiteConn(path)
	if err != nil {
		return 0, false, err
	}
	defer conn.Close()

	return readSchemaVersion(conn)
}

func readSchemaVersion(conn *sql.DB) (uint, bool, error) {
	exists, err := tableExistsConn(conn, migrationsTable)
	if err != nil {
		return 0, false, err
	}
	if !exists {
		return 0, false, migrate.ErrNilVersion
	}

	var version int64
	var dirty bool
	err = conn.QueryRow(fmt.Sprintf(`SELECT version, dirty FROM %s LIMIT 1`, migrationsTable)).Scan(&version, &dirty)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, migrate.ErrNilVersion
	}
	if err != nil {
		return 0, false, err
	}
	if version < 0 {
		return 0, dirty, migrate.ErrNilVersion
	}
	return uint(version), dirty, nil
}

// verifySchemaVersion は DB のマイグレーション版が schemaVersion と一致し dirty でないことを検証する。
func verifySchemaVersion(conn *sql.DB) error {
	version, dirty, err := readSchemaVersion(conn)
	if errors.Is(err, migrate.ErrNilVersion) {
		if dirty {
			return errors.New("database migration is dirty with nil version; migrate up has not completed cleanly")
		}
		return fmt.Errorf("database schema is not initialized (migrate up has not been run yet; expected version %d)", schemaVersion)
	}
	if err != nil {
		return err
	}
	if dirty {
		return fmt.Errorf("database migration version %d is dirty; fix and force version before starting", version)
	}
	if version < schemaVersion {
		return fmt.Errorf("database schema version %d is older than expected %d (migrate up has not been run yet)", version, schemaVersion)
	}
	if version > schemaVersion {
		return fmt.Errorf("database schema version %d is newer than this server (%d)", version, schemaVersion)
	}
	return nil
}
