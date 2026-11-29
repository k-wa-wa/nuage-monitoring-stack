package dbmigrate

import (
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"sync"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database"
	"github.com/golang-migrate/migrate/v4/source"
	"github.com/golang-migrate/migrate/v4/source/iofs"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

// MigrationsTable は golang-migrate が適用済みバージョンを記録する管理テーブル名である。
// SQLite と Postgres で共通に使える名前とし、旧 schema_migrations（version, applied_at）とも衝突しないよう別名にしている。
const MigrationsTable = "migrate_versions"

// SchemaVersion はバイナリに埋め込まれたマイグレーション SQL の最新バージョンである。
// DB スキーマは golang-migrate の SQL ファイル（migrations/*.sql）で増分管理し、
// 版が上がっても既存データを破棄しない。起動時は DB の版がこの定数と一致するかだけを検証する。
const SchemaVersion uint = 2

// Dialect は DB 種別（sqlite / postgres 等）ごとの接続・確認・golang-migrate ドライバ生成の違いを吸収する。
type Dialect interface {
	Name() string
	Open(target string) (*sql.DB, error)
	TableExists(conn *sql.DB, table string) (bool, error)
	PreMigrate(conn *sql.DB) error
	NewDatabaseDriver(conn *sql.DB, migrationsTable string) (database.Driver, error)
}

var (
	dialectsMu sync.RWMutex
	dialects   = make(map[string]Dialect)
)

// RegisterDialect は DSN の scheme（"sqlite", "postgres" 等）に対応する Dialect を登録する。
func RegisterDialect(scheme string, d Dialect) {
	dialectsMu.Lock()
	defer dialectsMu.Unlock()
	dialects[strings.ToLower(strings.TrimSpace(scheme))] = d
}

func getDialect(scheme string) (Dialect, error) {
	dialectsMu.RLock()
	defer dialectsMu.RUnlock()
	d, ok := dialects[scheme]
	if !ok {
		registered := make([]string, 0, len(dialects))
		for k := range dialects {
			registered = append(registered, k)
		}
		sort.Strings(registered)
		return nil, fmt.Errorf("database driver %q is not registered (available: %v)", scheme, registered)
	}
	return d, nil
}

// ParseTarget は DSN またはファイルパスから DB 種別の scheme と接続先文字列を取り出す。
// scheme が無い場合は SQLite のファイルパス（または :memory:）として扱う。
func ParseTarget(rawDSN string) (scheme string, target string, err error) {
	dsn := strings.TrimSpace(rawDSN)
	if dsn == "" {
		return "", "", errors.New("database DSN/path is empty")
	}

	if !strings.Contains(dsn, "://") {
		return "sqlite", dsn, nil
	}

	u, err := url.Parse(dsn)
	if err != nil {
		return "", "", fmt.Errorf("invalid database DSN: %w", err)
	}
	switch strings.ToLower(u.Scheme) {
	case "sqlite":
		trimmed := strings.TrimPrefix(dsn, u.Scheme+"://")
		if trimmed == "" {
			return "", "", errors.New("sqlite DSN path is empty")
		}
		return "sqlite", trimmed, nil
	case "postgres", "postgresql":
		return "postgres", dsn, nil
	default:
		return "", "", fmt.Errorf("unsupported database scheme %q", u.Scheme)
	}
}

func resolve(rawDSN string) (Dialect, string, error) {
	scheme, target, err := ParseTarget(rawDSN)
	if err != nil {
		return nil, "", err
	}
	d, err := getDialect(scheme)
	if err != nil {
		return nil, "", err
	}
	return d, target, nil
}

func newMigrator(conn *sql.DB, d Dialect) (*migrate.Migrate, source.Driver, error) {
	srcDrv, err := iofs.New(migrationsFS, "migrations")
	if err != nil {
		return nil, nil, fmt.Errorf("failed to open embedded migrations: %w", err)
	}

	dbDrv, err := d.NewDatabaseDriver(conn, MigrationsTable)
	if err != nil {
		_ = srcDrv.Close()
		return nil, nil, fmt.Errorf("failed to initialize %s migrate driver: %w", d.Name(), err)
	}

	m, err := migrate.NewWithInstance("iofs", srcDrv, d.Name(), dbDrv)
	if err != nil {
		_ = srcDrv.Close()
		return nil, nil, fmt.Errorf("failed to create migrate instance: %w", err)
	}

	return m, srcDrv, nil
}

// Up は DSN に対応する DB へ未適用のマイグレーションを最新版まで適用する。
// すでに最新版が適用済み（migrate.ErrNoChange）の場合は正常として nil を返す。
func Up(rawDSN string) error {
	d, target, err := resolve(rawDSN)
	if err != nil {
		return err
	}
	conn, err := d.Open(target)
	if err != nil {
		return err
	}
	defer conn.Close()

	if err := d.PreMigrate(conn); err != nil {
		return err
	}

	m, srcDrv, err := newMigrator(conn, d)
	if err != nil {
		return err
	}
	defer srcDrv.Close()

	if err := m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return err
	}
	return nil
}

// Down は適用済みのマイグレーションをすべて取り消す（全データが削除される）。
func Down(rawDSN string) error {
	d, target, err := resolve(rawDSN)
	if err != nil {
		return err
	}
	conn, err := d.Open(target)
	if err != nil {
		return err
	}
	defer conn.Close()

	m, srcDrv, err := newMigrator(conn, d)
	if err != nil {
		return err
	}
	defer srcDrv.Close()

	if err := m.Down(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return err
	}
	return nil
}

// Version は DSN で指定された DB の現在のマイグレーション版と dirty 状態を返す。
func Version(rawDSN string) (uint, bool, error) {
	d, target, err := resolve(rawDSN)
	if err != nil {
		return 0, false, err
	}
	conn, err := d.Open(target)
	if err != nil {
		return 0, false, err
	}
	defer conn.Close()

	return ReadConnectionVersion(conn, d)
}

// ReadConnectionVersion は開いている DB 接続から現在のマイグレーション版と dirty 状態を読む。
func ReadConnectionVersion(conn *sql.DB, d Dialect) (uint, bool, error) {
	exists, err := d.TableExists(conn, MigrationsTable)
	if err != nil {
		return 0, false, err
	}
	if !exists {
		return 0, false, migrate.ErrNilVersion
	}

	var version int64
	var dirty bool
	err = conn.QueryRow(fmt.Sprintf(`SELECT version, dirty FROM %s LIMIT 1`, MigrationsTable)).Scan(&version, &dirty)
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

// VerifyConnectionVersion は DB のマイグレーション版が SchemaVersion と一致し dirty でないことを検証する。
func VerifyConnectionVersion(conn *sql.DB, d Dialect) error {
	version, dirty, err := ReadConnectionVersion(conn, d)
	if errors.Is(err, migrate.ErrNilVersion) {
		if dirty {
			return errors.New("database migration is dirty with nil version; migrate up has not completed cleanly")
		}
		return fmt.Errorf("database schema is not initialized (migrate up has not been run yet; expected version %d)", SchemaVersion)
	}
	if err != nil {
		return err
	}
	if dirty {
		return fmt.Errorf("database migration version %d is dirty; fix and force version before starting", version)
	}
	if version < SchemaVersion {
		return fmt.Errorf("database schema version %d is older than expected %d (migrate up has not been run yet)", version, SchemaVersion)
	}
	if version > SchemaVersion {
		return fmt.Errorf("database schema version %d is newer than this server (%d)", version, SchemaVersion)
	}
	return nil
}
