package dbmigrate

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/golang-migrate/migrate/v4"
	migratepgx "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	_ "github.com/jackc/pgx/v5/stdlib"
)

//go:embed migrations/*.sql
var migrationsFS embed.FS

// MigrationsTable は golang-migrate が適用済みバージョンを記録する管理テーブル名である。
const MigrationsTable = "migrate_versions"

// SchemaVersion はバイナリに埋め込まれたマイグレーション SQL の最新バージョンである。
// DB スキーマは golang-migrate の SQL ファイル（migrations/*.sql）で増分管理し、
// 起動時は DB の版がこの定数と一致するかだけを検証する。
const SchemaVersion uint = 1

// ValidateDSN は Postgres 接続用の DSN を検証し、前後の空白を除いた文字列を返す。
func ValidateDSN(rawDSN string) (string, error) {
	dsn := strings.TrimSpace(rawDSN)
	if dsn == "" {
		return "", errors.New("POSTGRES_DSN is empty")
	}
	u, err := url.Parse(dsn)
	if err != nil {
		var uerr *url.Error
		if errors.As(err, &uerr) && uerr.Err != nil {
			return "", fmt.Errorf("invalid POSTGRES_DSN: %v", uerr.Err)
		}
		return "", errors.New("invalid POSTGRES_DSN")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "postgres" && scheme != "postgresql" {
		return "", fmt.Errorf("unsupported POSTGRES_DSN scheme %q (expected postgres or postgresql)", u.Scheme)
	}
	if strings.TrimSpace(u.Host) == "" {
		return "", errors.New("POSTGRES_DSN host is empty")
	}
	return dsn, nil
}

// OpenConn は Postgres へ接続し、疎通確認済みの *sql.DB を返す。
func OpenConn(rawDSN string) (*sql.DB, error) {
	dsn, err := ValidateDSN(rawDSN)
	if err != nil {
		return nil, err
	}
	conn, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	if err := conn.Ping(); err != nil {
		conn.Close()
		return nil, err
	}
	return conn, nil
}

// WaitAndOpen は Postgres が接続可能になるまで待機して *sql.DB を返す。
func WaitAndOpen(ctx context.Context, rawDSN string, interval time.Duration) (*sql.DB, error) {
	dsn, err := ValidateDSN(rawDSN)
	if err != nil {
		return nil, err
	}
	if interval <= 0 {
		interval = time.Second
	}

	conn, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}

	var lastErr error
	for {
		pingCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		err := conn.PingContext(pingCtx)
		cancel()
		if err == nil {
			return conn, nil
		}
		lastErr = err

		select {
		case <-ctx.Done():
			conn.Close()
			if lastErr != nil {
				return nil, fmt.Errorf("timed out waiting for postgres (%v): %w", ctx.Err(), lastErr)
			}
			return nil, ctx.Err()
		case <-time.After(interval):
		}
	}
}

func newMigrator(conn *sql.DB) (*migrate.Migrate, source.Driver, error) {
	srcDrv, err := iofs.New(migrationsFS, "migrations")
	if err != nil {
		return nil, nil, fmt.Errorf("failed to open embedded migrations: %w", err)
	}

	dbDrv, err := migratepgx.WithInstance(conn, &migratepgx.Config{
		MigrationsTable: MigrationsTable,
	})
	if err != nil {
		_ = srcDrv.Close()
		return nil, nil, fmt.Errorf("failed to initialize postgres migrate driver: %w", err)
	}

	m, err := migrate.NewWithInstance("iofs", srcDrv, "postgres", dbDrv)
	if err != nil {
		_ = srcDrv.Close()
		return nil, nil, fmt.Errorf("failed to create migrate instance: %w", err)
	}

	return m, srcDrv, nil
}

// Up は未適用のマイグレーションを最新版まで適用する。
// すでに最新版が適用済み（migrate.ErrNoChange）の場合は正常として nil を返す。
func Up(rawDSN string) error {
	return UpWithWait(context.Background(), rawDSN, 0)
}

// UpWithWait は Postgres の起動を最大 waitTimeout まで待ってから未適用のマイグレーションを適用する。
func UpWithWait(ctx context.Context, rawDSN string, waitTimeout time.Duration) error {
	var (
		conn *sql.DB
		err  error
	)
	if waitTimeout > 0 {
		waitCtx, cancel := context.WithTimeout(ctx, waitTimeout)
		defer cancel()
		conn, err = WaitAndOpen(waitCtx, rawDSN, time.Second)
	} else {
		conn, err = OpenConn(rawDSN)
	}
	if err != nil {
		return err
	}
	defer conn.Close()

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

// Down は適用済みのマイグレーションをすべて取り消す（全データが削除される）。
func Down(rawDSN string) error {
	conn, err := OpenConn(rawDSN)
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

// Version は DSN で指定された DB の現在のマイグレーション版と dirty 状態を返す。
func Version(rawDSN string) (uint, bool, error) {
	conn, err := OpenConn(rawDSN)
	if err != nil {
		return 0, false, err
	}
	defer conn.Close()

	return ReadConnectionVersion(conn)
}

func tableExists(conn *sql.DB, table string) (bool, error) {
	var exists bool
	err := conn.QueryRow(
		`SELECT EXISTS (
			SELECT 1 FROM information_schema.tables
			WHERE table_schema = current_schema() AND table_name = $1
		)`,
		table,
	).Scan(&exists)
	return exists, err
}

// ReadConnectionVersion は開いている DB 接続から現在のマイグレーション版と dirty 状態を読む。
func ReadConnectionVersion(conn *sql.DB) (uint, bool, error) {
	exists, err := tableExists(conn, MigrationsTable)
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
func VerifyConnectionVersion(conn *sql.DB) error {
	version, dirty, err := ReadConnectionVersion(conn)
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
