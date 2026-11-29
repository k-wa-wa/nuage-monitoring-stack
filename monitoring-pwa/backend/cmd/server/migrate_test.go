package main

import (
	"database/sql"
	"net"
	"testing"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/dbmigrate"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgrestest"
)

func TestRunMigrateSubcommand(t *testing.T) {
	t.Run("secret 無しで POSTGRES_DSN のみ指定して migrate up が成功し再実行も正常終了すること", func(t *testing.T) {
		dsn := postgrestest.CreateTestDSN(t)
		t.Setenv("POSTGRES_DSN", dsn)
		// VAPID や USERS_JSON 等は空にしていても migrate up は動くこと
		t.Setenv("VAPID_PUBLIC_KEY", "")
		t.Setenv("VAPID_PRIVATE_KEY", "")
		t.Setenv("COOKIE_SIGNING_KEY", "")
		t.Setenv("USERS_JSON", "")
		t.Setenv("BOT_USERS_JSON", "")

		if code := runMigrate([]string{"up"}); code != 0 {
			t.Fatalf("expected exit code 0 on first migrate up, got %d", code)
		}
		// 変更なし（ErrNoChange）でも 0 で終わること
		if code := runMigrate([]string{"up"}); code != 0 {
			t.Fatalf("expected exit code 0 on idempotent migrate up, got %d", code)
		}
		if code := runMigrate([]string{"version"}); code != 0 {
			t.Fatalf("expected exit code 0 on migrate version, got %d", code)
		}
		// down は --all なしでは拒否され、--all 付きで成功すること
		if code := runMigrate([]string{"down"}); code == 0 {
			t.Fatal("expected non-zero exit code for migrate down without --all")
		}
		if code := runMigrate([]string{"down", "--all"}); code != 0 {
			t.Fatalf("expected exit code 0 for migrate down --all, got %d", code)
		}
	})

	t.Run("POSTGRES_DSN 未設定・dirty な DB・不正な引数・接続不能時は 0 以外の終了コードを返すこと", func(t *testing.T) {
		t.Setenv("POSTGRES_DSN", "")
		if code := runMigrate([]string{"up"}); code == 0 {
			t.Fatal("expected non-zero exit code when POSTGRES_DSN is empty")
		}

		dsn := postgrestest.CreateTestDSN(t)
		t.Setenv("POSTGRES_DSN", dsn)

		if code := runMigrate([]string{"up"}); code != 0 {
			t.Fatalf("setup migrate up failed with code %d", code)
		}

		conn, err := sql.Open("pgx", dsn)
		if err != nil {
			t.Fatalf("sql.Open failed: %v", err)
		}
		if _, err := conn.Exec(`UPDATE ` + dbmigrate.MigrationsTable + ` SET dirty = TRUE`); err != nil {
			t.Fatalf("mark dirty failed: %v", err)
		}
		conn.Close()

		if code := runMigrate([]string{"up"}); code == 0 {
			t.Fatal("expected non-zero exit code for dirty database on migrate up")
		}
		if code := runMigrate([]string{"version"}); code == 0 {
			t.Fatal("expected non-zero exit code for dirty database on migrate version")
		}
		if code := runMigrate([]string{"unknown"}); code == 0 {
			t.Fatal("expected non-zero exit code for unknown migrate subcommand")
		}
		if code := runMigrate(nil); code == 0 {
			t.Fatal("expected non-zero exit code when migrate subcommand is omitted")
		}

		// Postgres に接続できない場合は待機タイムアウト後に 0 以外で終了すること
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("net.Listen failed: %v", err)
		}
		addr := ln.Addr().String()
		ln.Close()

		origTimeout := migrateWaitTimeout
		migrateWaitTimeout = 200 * time.Millisecond
		t.Cleanup(func() { migrateWaitTimeout = origTimeout })

		t.Setenv("POSTGRES_DSN", "postgres://postgres:postgres@"+addr+"/postgres?sslmode=disable&connect_timeout=1")
		if code := runMigrate([]string{"up"}); code == 0 {
			t.Fatal("expected non-zero exit code when postgres is unreachable")
		}
	})
}
