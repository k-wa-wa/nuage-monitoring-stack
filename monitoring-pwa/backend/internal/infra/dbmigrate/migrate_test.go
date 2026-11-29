package dbmigrate

import (
	"context"
	"io"
	"io/fs"
	"net"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-migrate/migrate/v4/source"
	"github.com/jackc/pgx/v5"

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
		{name: "不正なURLエスケープ", raw: "postgres://u:supersecret%zz@h/db", wantErr: true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ValidateDSN(tc.raw)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error for %q, got %q", tc.raw, got)
				}
				if strings.Contains(err.Error(), "supersecret") {
					t.Fatalf("error message leaked password: %v", err)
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

func TestMigrationReleasesConnections(t *testing.T) {
	dsn := postgrestest.CreateTestDSN(t)
	if err := Up(dsn); err != nil {
		t.Fatal(err)
	}
	if err := Down(dsn); err != nil {
		t.Fatal(err)
	}

	admin, err := OpenConn(os.Getenv("TEST_POSTGRES_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	// マイグレーションの接続が残っていれば、FORCE を付けない DROP DATABASE は失敗する。
	dbName := pgx.Identifier{strings.TrimPrefix(u.Path, "/")}
	if _, err := admin.Exec("DROP DATABASE " + dbName.Sanitize()); err != nil {
		t.Fatalf("DROP DATABASE after Up and Down: %v", err)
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

	t.Run("最初はつながらず途中で Postgres が起動した場合に再試行して up が成功すること", func(t *testing.T) {
		realDSN := postgrestest.CreateTestDSN(t)
		realURL, err := url.Parse(realDSN)
		if err != nil {
			t.Fatalf("url.Parse failed: %v", err)
		}
		realAddr := realURL.Host

		reserveLn, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("net.Listen failed: %v", err)
		}
		proxyAddr := reserveLn.Addr().String()
		reserveLn.Close()

		proxyURL := *realURL
		proxyURL.Host = proxyAddr
		q := proxyURL.Query()
		q.Set("connect_timeout", "1")
		proxyURL.RawQuery = q.Encode()

		ctx, cancel := context.WithCancel(context.Background())
		listenErr := make(chan error, 1)
		var wg sync.WaitGroup
		var mu sync.Mutex
		var ln net.Listener
		var conns []net.Conn
		t.Cleanup(func() {
			cancel()
			mu.Lock()
			if ln != nil {
				_ = ln.Close()
			}
			for _, c := range conns {
				_ = c.Close()
			}
			mu.Unlock()
			wg.Wait()
			select {
			case err := <-listenErr:
				t.Errorf("net.Listen(%s) failed: %v", proxyAddr, err)
			default:
			}
		})

		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			case <-ctx.Done():
				return
			case <-time.After(1200 * time.Millisecond):
			}

			l, err := net.Listen("tcp", proxyAddr)
			if err != nil {
				listenErr <- err
				cancel()
				return
			}
			mu.Lock()
			if ctx.Err() != nil {
				mu.Unlock()
				_ = l.Close()
				return
			}
			ln = l
			mu.Unlock()

			for {
				clientConn, err := l.Accept()
				if err != nil {
					return
				}
				backendConn, err := net.Dial("tcp", realAddr)
				if err != nil {
					_ = clientConn.Close()
					continue
				}
				mu.Lock()
				conns = append(conns, clientConn, backendConn)
				mu.Unlock()

				wg.Add(2)
				go func() {
					defer wg.Done()
					_, _ = io.Copy(backendConn, clientConn)
					_ = backendConn.Close()
				}()
				go func() {
					defer wg.Done()
					_, _ = io.Copy(clientConn, backendConn)
					_ = clientConn.Close()
				}()
			}
		}()

		start := time.Now()
		if err := UpWithWait(ctx, proxyURL.String(), 10*time.Second); err != nil {
			t.Fatalf("UpWithWait failed after delayed startup: %v", err)
		}
		if elapsed := time.Since(start); elapsed < 1*time.Second {
			t.Fatalf("expected UpWithWait to wait and retry before proxy started, elapsed=%v", elapsed)
		}

		ver, dirty, err := Version(realDSN)
		if err != nil || dirty || ver != SchemaVersion {
			t.Fatalf("got version=%d dirty=%v err=%v, want version=%d dirty=false", ver, dirty, err, SchemaVersion)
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
