package main

import (
	"database/sql"
	"path/filepath"
	"testing"

	_ "modernc.org/sqlite"
)

func TestRunMigrateSubcommand(t *testing.T) {
	t.Run("secret 無しで DB_PATH のみ指定して migrate up が成功し再実行も正常終了すること", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "subcmd.db")
		t.Setenv("DB_PATH", dbPath)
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

	t.Run("DB_DSN で sqlite:// スキームを指定しても migrate up が動作すること", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "dsn.db")
		t.Setenv("DB_DSN", "sqlite://"+dbPath)
		if code := runMigrate([]string{"up"}); code != 0 {
			t.Fatalf("expected exit code 0 on migrate up with DB_DSN, got %d", code)
		}
		if code := runMigrate([]string{"version"}); code != 0 {
			t.Fatalf("expected exit code 0 on migrate version with DB_DSN, got %d", code)
		}
	})

	t.Run("dirty な DB や不正な引数では 0 以外の終了コードを返すこと", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "dirty.db")
		t.Setenv("DB_PATH", dbPath)

		if code := runMigrate([]string{"up"}); code != 0 {
			t.Fatalf("setup migrate up failed with code %d", code)
		}

		conn, err := sql.Open("sqlite", dbPath)
		if err != nil {
			t.Fatalf("sql.Open failed: %v", err)
		}
		if _, err := conn.Exec(`UPDATE migrate_versions SET dirty = 1`); err != nil {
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
	})
}
