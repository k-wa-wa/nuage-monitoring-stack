package postgrestest

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"strings"
	"testing"

	_ "github.com/jackc/pgx/v5/stdlib"
)

// CreateTestDSN は TEST_POSTGRES_DSN が指す Postgres サーバー上にテスト専用の一時 DB を作成し、
// その DB を指す DSN を返す。テスト終了時に DROP DATABASE ... WITH (FORCE) で削除する。
// TEST_POSTGRES_DSN が未設定の場合は skip せずエラー終了する。
func CreateTestDSN(t *testing.T) string {
	t.Helper()
	baseDSN := strings.TrimSpace(os.Getenv("TEST_POSTGRES_DSN"))
	if baseDSN == "" {
		t.Fatal("TEST_POSTGRES_DSN is required for Postgres tests")
	}

	u, err := url.Parse(baseDSN)
	if err != nil {
		t.Fatalf("invalid TEST_POSTGRES_DSN: %v", err)
	}

	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		t.Fatalf("rand.Read failed: %v", err)
	}
	dbName := "test_" + hex.EncodeToString(buf)

	adminConn, err := sql.Open("pgx", baseDSN)
	if err != nil {
		t.Fatalf("sql.Open(TEST_POSTGRES_DSN) failed: %v", err)
	}
	if _, err := adminConn.Exec(fmt.Sprintf(`CREATE DATABASE %s`, dbName)); err != nil {
		adminConn.Close()
		t.Fatalf("CREATE DATABASE %s failed: %v", dbName, err)
	}
	if err := adminConn.Close(); err != nil {
		t.Fatalf("adminConn.Close failed: %v", err)
	}

	t.Cleanup(func() {
		cleanupConn, err := sql.Open("pgx", baseDSN)
		if err != nil {
			t.Errorf("cleanup sql.Open failed: %v", err)
			return
		}
		defer cleanupConn.Close()
		if _, err := cleanupConn.Exec(fmt.Sprintf(`DROP DATABASE IF EXISTS %s WITH (FORCE)`, dbName)); err != nil {
			t.Errorf("DROP DATABASE %s failed: %v", dbName, err)
		}
	})

	testURL := *u
	testURL.Path = "/" + dbName
	return testURL.String()
}
