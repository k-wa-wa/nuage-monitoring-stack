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

	"github.com/golang-migrate/migrate/v4"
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

func TestMigration002RemovesGenericChannel(t *testing.T) {
	dsn := postgrestest.CreateTestDSN(t)
	conn, err := OpenConn(dsn)
	if err != nil {
		t.Fatalf("OpenConn failed: %v", err)
	}
	if err := runMigration(conn, func(m *migrate.Migrate) error { return m.Migrate(1) }); err != nil {
		t.Fatalf("migrate to v1 failed: %v", err)
	}

	// v1 時点では C04GENERIC が存在するため、関連レコードを入れてから v2 へ上げる
	admin, err := OpenConn(dsn)
	if err != nil {
		t.Fatalf("OpenConn failed: %v", err)
	}
	defer admin.Close()

	if _, err := admin.Exec(`
		INSERT INTO messages (channel_id, ts, username, text, created_at, updated_at)
		VALUES
			('C04GENERIC', '1700000000.000001', 'bot', 'old generic', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
			('C05GENERAL', '1700000000.000002', 'alice', 'keep me', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
		INSERT INTO channel_reads (user_id, channel_id, last_read_ts)
		VALUES ('U01ALICE', 'C04GENERIC', '1700000000.000001');
	`); err != nil {
		t.Fatalf("seed v1 data failed: %v", err)
	}

	if err := Up(dsn); err != nil {
		t.Fatalf("Up to v2 failed: %v", err)
	}

	var genericChannels, genericMsgs, genericReads, generalMsgs int
	_ = admin.QueryRow(`SELECT COUNT(*) FROM channels WHERE id = 'C04GENERIC'`).Scan(&genericChannels)
	_ = admin.QueryRow(`SELECT COUNT(*) FROM messages WHERE channel_id = 'C04GENERIC'`).Scan(&genericMsgs)
	_ = admin.QueryRow(`SELECT COUNT(*) FROM channel_reads WHERE channel_id = 'C04GENERIC'`).Scan(&genericReads)
	_ = admin.QueryRow(`SELECT COUNT(*) FROM messages WHERE channel_id = 'C05GENERAL' AND text = 'keep me'`).Scan(&generalMsgs)

	if genericChannels != 0 || genericMsgs != 0 || genericReads != 0 {
		t.Fatalf("expected C04GENERIC data deleted, got ch=%d msg=%d read=%d", genericChannels, genericMsgs, genericReads)
	}
	if generalMsgs != 1 {
		t.Fatalf("expected C05GENERAL message preserved, got %d", generalMsgs)
	}
}

func TestMigration003MessageReactions(t *testing.T) {
	dsn := postgrestest.CreateTestDSN(t)
	if err := Up(dsn); err != nil {
		t.Fatalf("Up failed: %v", err)
	}
	admin, err := OpenConn(dsn)
	if err != nil {
		t.Fatalf("OpenConn failed: %v", err)
	}
	defer admin.Close()

	var messageID int64
	if err := admin.QueryRow(`
		INSERT INTO messages (channel_id, ts, username, text, created_at, updated_at)
		VALUES ('C05GENERAL', '1700000000.000001', 'alice', 'q', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
		RETURNING id`).Scan(&messageID); err != nil {
		t.Fatalf("seed message failed: %v", err)
	}
	insert := `INSERT INTO message_reactions (message_id, user_id, name, created_at) VALUES ($1, $2, $3, CURRENT_TIMESTAMP)`
	if _, err := admin.Exec(insert, messageID, "U01BOT", "eyes"); err != nil {
		t.Fatalf("insert reaction failed: %v", err)
	}
	if _, err := admin.Exec(insert, messageID, "U01BOT", "eyes"); err == nil {
		t.Fatal("expected unique violation for the same message, user and name")
	}
	if _, err := admin.Exec(insert, messageID, "U02BOT", "eyes"); err != nil {
		t.Fatalf("another user's reaction must be allowed: %v", err)
	}
	if _, err := admin.Exec(`DELETE FROM messages WHERE id = $1`, messageID); err != nil {
		t.Fatalf("delete message failed: %v", err)
	}
	var left int
	_ = admin.QueryRow(`SELECT COUNT(*) FROM message_reactions`).Scan(&left)
	if left != 0 {
		t.Fatalf("reactions must be deleted with the message, got %d", left)
	}

	conn, err := OpenConn(dsn)
	if err != nil {
		t.Fatalf("OpenConn failed: %v", err)
	}
	if err := runMigration(conn, func(m *migrate.Migrate) error { return m.Migrate(2) }); err != nil {
		t.Fatalf("migrate down to v2 failed: %v", err)
	}
	var exists bool
	_ = admin.QueryRow(`SELECT to_regclass('message_reactions') IS NOT NULL`).Scan(&exists)
	if exists {
		t.Fatal("message_reactions must be dropped by the down migration")
	}
}

func TestMigration004ChannelNotificationSettings(t *testing.T) {
	dsn := postgrestest.CreateTestDSN(t)
	prior, err := OpenConn(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := runMigration(prior, func(m *migrate.Migrate) error { return m.Migrate(3) }); err != nil {
		t.Fatal(err)
	}
	admin, err := OpenConn(dsn)
	if err != nil {
		t.Fatalf("OpenConn failed: %v", err)
	}
	defer admin.Close()

	if _, err := admin.Exec(`
		INSERT INTO subscriptions(endpoint, p256dh, auth, created_at)
		VALUES ('https://push.example/legacy', 'k', 'a', now());
		INSERT INTO messages(channel_id, ts, text, created_at, updated_at)
		VALUES ('C03KEEL', '1.0', 'existing post', now(), now());`); err != nil {
		t.Fatal(err)
	}
	if err := Up(dsn); err != nil {
		t.Fatal(err)
	}
	var preserved bool
	if err := admin.QueryRow(`SELECT
		EXISTS (SELECT FROM messages WHERE channel_id = 'C03KEEL' AND text = 'existing post')
		AND EXISTS (SELECT FROM subscriptions WHERE endpoint = 'https://push.example/legacy' AND user_id = '')
		AND NOT EXISTS (SELECT FROM channel_notification_settings)`).Scan(&preserved); err != nil || !preserved {
		t.Fatalf("existing data after migration: preserved=%v err=%v", preserved, err)
	}

	insert := `INSERT INTO channel_notification_settings (user_id, channel_id, mode, updated_at) VALUES ($1, $2, $3, CURRENT_TIMESTAMP)`
	if _, err := admin.Exec(insert, "U01ALICE", "C03KEEL", "silent"); err != nil {
		t.Fatalf("insert notification setting failed: %v", err)
	}
	if _, err := admin.Exec(insert, "U02BOB", "C03KEEL", "invalid"); err == nil {
		t.Fatal("expected check constraint violation for invalid mode")
	}
	if _, err := admin.Exec(`INSERT INTO channels (id, name, is_channel, created_at) VALUES ('C99TEMP', 'temp', TRUE, CURRENT_TIMESTAMP)`); err != nil {
		t.Fatalf("insert temp channel failed: %v", err)
	}
	if _, err := admin.Exec(insert, "U01ALICE", "C99TEMP", "off"); err != nil {
		t.Fatalf("insert setting for temp channel failed: %v", err)
	}
	if _, err := admin.Exec(`DELETE FROM channels WHERE id = 'C99TEMP'`); err != nil {
		t.Fatalf("delete temp channel failed: %v", err)
	}
	var left int
	if err := admin.QueryRow(`SELECT COUNT(*) FROM channel_notification_settings WHERE channel_id = 'C99TEMP'`).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Fatalf("notification settings must be deleted with channel, got %d", left)
	}

	conn, err := OpenConn(dsn)
	if err != nil {
		t.Fatalf("OpenConn failed: %v", err)
	}
	if err := runMigration(conn, func(m *migrate.Migrate) error { return m.Migrate(3) }); err != nil {
		t.Fatalf("migrate down to v3 failed: %v", err)
	}
	var exists bool
	if err := admin.QueryRow(`SELECT to_regclass('channel_notification_settings') IS NOT NULL`).Scan(&exists); err != nil {
		t.Fatal(err)
	}
	if exists {
		t.Fatal("channel_notification_settings must be dropped by the down migration")
	}
}
