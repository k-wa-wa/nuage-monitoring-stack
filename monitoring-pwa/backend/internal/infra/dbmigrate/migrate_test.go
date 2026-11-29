package dbmigrate

import (
	"context"
	"io/fs"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/golang-migrate/migrate/v4/source"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgrestest"
)

func TestEmbeddedSchemaVersionMatchesFiles(t *testing.T) {
	entries, err := fs.ReadDir(migrationsFS, "migrations")
	if err != nil {
		t.Fatalf("ReadDir failed: %v", err)
	}
	var maxVersion uint
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		m, err := source.DefaultParse(e.Name())
		if err != nil {
			t.Fatalf("unexpected file %s in migrations: %v", e.Name(), err)
		}
		if m.Version > maxVersion {
			maxVersion = m.Version
		}
	}
	if maxVersion != SchemaVersion {
		t.Fatalf("SchemaVersion (%d) does not match max embedded migration version (%d)", SchemaVersion, maxVersion)
	}
}

func TestValidateDSN(t *testing.T) {
	cases := []struct {
		name    string
		raw     string
		want    string
		wantErr bool
	}{
		{
			name: "postgres scheme",
			raw:  "postgres://user:pass@localhost:5432/pwa?sslmode=disable",
			want: "postgres://user:pass@localhost:5432/pwa?sslmode=disable",
		},
		{
			name: "postgresql scheme",
			raw:  "  postgresql://localhost:5432/pwa  ",
			want: "postgresql://localhost:5432/pwa",
		},
		{name: "空文字", raw: "   ", wantErr: true},
		{name: "ファイルパス", raw: "/data/monitoring-pwa.db", wantErr: true},
		{name: "sqlite scheme", raw: "sqlite:///data/monitoring-pwa.db", wantErr: true},
		{name: "mysql scheme", raw: "mysql://localhost/pwa", wantErr: true},
		{name: "host が空", raw: "postgres:///pwa", wantErr: true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ValidateDSN(tc.raw)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error for %q, got %q", tc.raw, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error for %q: %v", tc.raw, err)
			}
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestUpWithWait(t *testing.T) {
	t.Run("接続できない Postgres は待機タイムアウト後にエラーを返すこと", func(t *testing.T) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("net.Listen failed: %v", err)
		}
		addr := ln.Addr().String()
		ln.Close()

		dsn := "postgres://postgres:postgres@" + addr + "/postgres?sslmode=disable&connect_timeout=1"
		err = UpWithWait(context.Background(), dsn, 250*time.Millisecond)
		if err == nil || !strings.Contains(err.Error(), "timed out") {
			t.Fatalf("expected timeout error, got %v", err)
		}
	})

	t.Run("正常な Postgres へは UpWithWait が成功し版が一致すること", func(t *testing.T) {
		dsn := postgrestest.CreateTestDSN(t)
		if err := UpWithWait(context.Background(), dsn, 5*time.Second); err != nil {
			t.Fatalf("UpWithWait failed: %v", err)
		}
		ver, dirty, err := Version(dsn)
		if err != nil || dirty || ver != SchemaVersion {
			t.Fatalf("got version=%d dirty=%v err=%v, want version=%d dirty=false", ver, dirty, err, SchemaVersion)
		}
	})
}
