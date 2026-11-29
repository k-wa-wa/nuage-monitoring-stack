package dbmigrate

import (
	"database/sql"
	"io/fs"
	"strings"
	"testing"

	"github.com/golang-migrate/migrate/v4/database"
	"github.com/golang-migrate/migrate/v4/source"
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

func TestParseTarget(t *testing.T) {
	cases := []struct {
		name       string
		raw        string
		wantScheme string
		wantTarget string
		wantErr    bool
	}{
		{name: "通常のファイルパス", raw: "/data/monitoring-pwa.db", wantScheme: "sqlite", wantTarget: "/data/monitoring-pwa.db"},
		{name: "相対パス", raw: "./monitoring-pwa.db", wantScheme: "sqlite", wantTarget: "./monitoring-pwa.db"},
		{name: "sqlite scheme", raw: "sqlite:///data/monitoring-pwa.db", wantScheme: "sqlite", wantTarget: "/data/monitoring-pwa.db"},
		{name: "postgres scheme", raw: "postgres://user:pass@localhost:5432/pwa?sslmode=disable", wantScheme: "postgres", wantTarget: "postgres://user:pass@localhost:5432/pwa?sslmode=disable"},
		{name: "postgresql scheme", raw: "postgresql://localhost/pwa", wantScheme: "postgres", wantTarget: "postgresql://localhost/pwa"},
		{name: "未対応 scheme", raw: "mysql://localhost/pwa", wantErr: true},
		{name: "空文字", raw: "   ", wantErr: true},
		{name: "sqlite scheme のパス空", raw: "sqlite://", wantErr: true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			scheme, target, err := ParseTarget(tc.raw)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error for %q, got scheme=%q target=%q", tc.raw, scheme, target)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error for %q: %v", tc.raw, err)
			}
			if scheme != tc.wantScheme || target != tc.wantTarget {
				t.Fatalf("got (%q, %q), want (%q, %q)", scheme, target, tc.wantScheme, tc.wantTarget)
			}
		})
	}
}

type stubUnimplementedDialect struct {
	name string
}

func (s stubUnimplementedDialect) Name() string { return s.name }
func (s stubUnimplementedDialect) Open(string) (*sql.DB, error) {
	return nil, nil
}
func (s stubUnimplementedDialect) TableExists(*sql.DB, string) (bool, error) {
	return false, nil
}
func (s stubUnimplementedDialect) PreMigrate(*sql.DB) error { return nil }
func (s stubUnimplementedDialect) NewDatabaseDriver(*sql.DB, string) (database.Driver, error) {
	return nil, nil
}

func TestDialectResolution(t *testing.T) {
	err := Up("postgres://localhost/pwa")
	if err == nil || !strings.Contains(err.Error(), "postgres") {
		t.Fatalf("expected unregistered driver error mentioning postgres, got %v", err)
	}

	RegisterDialect("stub", stubUnimplementedDialect{name: "stub"})
	t.Cleanup(func() {
		dialectsMu.Lock()
		delete(dialects, "stub")
		dialectsMu.Unlock()
	})
	d, err := getDialect("stub")
	if err != nil || d.Name() != "stub" {
		t.Fatalf("expected registered stub dialect, got %v (err=%v)", d, err)
	}
}
