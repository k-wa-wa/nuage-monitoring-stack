package sqlite

import (
	"database/sql"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

func tableExists(t *testing.T, db *DB, name string) bool {
	t.Helper()
	exists, err := tableExistsConn(db.conn, name)
	if err != nil {
		t.Fatalf("sqlite_master query failed: %v", err)
	}
	return exists
}

func indexExists(t *testing.T, conn *sql.DB, name string) bool {
	t.Helper()
	var n int
	if err := conn.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?`, name).Scan(&n); err != nil {
		t.Fatalf("sqlite_master index query failed: %v", err)
	}
	return n > 0
}

type columnInfo struct {
	name      string
	colType   string
	notNull   int
	dfltValue string
	hasDflt   bool
	pk        int
}

func readTableColumns(t *testing.T, conn *sql.DB, table string) []columnInfo {
	t.Helper()
	rows, err := conn.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		t.Fatalf("PRAGMA table_info(%s) failed: %v", table, err)
	}
	defer rows.Close()

	var cols []columnInfo
	for rows.Next() {
		var cid int
		var c columnInfo
		var dflt sql.NullString
		if err := rows.Scan(&cid, &c.name, &c.colType, &c.notNull, &dflt, &c.pk); err != nil {
			t.Fatalf("scan table_info(%s) failed: %v", table, err)
		}
		c.dfltValue = dflt.String
		c.hasDflt = dflt.Valid
		cols = append(cols, c)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("rows.Err() for %s: %v", table, err)
	}
	return cols
}

func readIndexColumns(t *testing.T, conn *sql.DB, indexName string) []string {
	t.Helper()
	rows, err := conn.Query(`PRAGMA index_info(` + indexName + `)`)
	if err != nil {
		t.Fatalf("PRAGMA index_info(%s) failed: %v", indexName, err)
	}
	defer rows.Close()

	var cols []string
	for rows.Next() {
		var seqno, cid int
		var name string
		if err := rows.Scan(&seqno, &cid, &name); err != nil {
			t.Fatalf("scan index_info(%s) failed: %v", indexName, err)
		}
		cols = append(cols, name)
	}
	return cols
}

const legacyV3SchemaDDL = `
	CREATE TABLE subscriptions (
		endpoint TEXT PRIMARY KEY,
		p256dh TEXT NOT NULL,
		auth TEXT NOT NULL,
		created_at TIMESTAMP NOT NULL,
		user_id TEXT NOT NULL DEFAULT ''
	);
	CREATE TABLE schema_migrations (
		version INTEGER PRIMARY KEY,
		applied_at TIMESTAMP NOT NULL
	);
	INSERT INTO schema_migrations (version, applied_at) VALUES (3, '2026-10-01T00:00:00Z');
	CREATE TABLE channels (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		is_channel INTEGER NOT NULL DEFAULT 1,
		is_im INTEGER NOT NULL DEFAULT 0,
		dm_user_id TEXT NOT NULL DEFAULT '',
		topic TEXT NOT NULL DEFAULT '',
		purpose TEXT NOT NULL DEFAULT '',
		created_at TIMESTAMP NOT NULL
	);
	CREATE TABLE messages (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		channel_id TEXT NOT NULL,
		ts TEXT NOT NULL,
		thread_ts TEXT NOT NULL DEFAULT '',
		user_id TEXT NOT NULL DEFAULT '',
		bot_id TEXT NOT NULL DEFAULT '',
		username TEXT NOT NULL DEFAULT '',
		text TEXT NOT NULL,
		blocks TEXT NOT NULL DEFAULT '',
		level TEXT NOT NULL DEFAULT '',
		source_kind TEXT NOT NULL DEFAULT '',
		details TEXT NOT NULL DEFAULT '',
		url TEXT NOT NULL DEFAULT '',
		alert_status TEXT NOT NULL DEFAULT '',
		fired_at TIMESTAMP,
		resolved_at TIMESTAMP,
		created_at TIMESTAMP NOT NULL,
		updated_at TIMESTAMP NOT NULL,
		UNIQUE(channel_id, ts)
	);
	CREATE INDEX idx_messages_channel_thread_ts ON messages(channel_id, thread_ts, ts);
	CREATE INDEX idx_messages_activity ON messages(source_kind, thread_ts, ts);
	CREATE TABLE channel_reads (
		user_id TEXT NOT NULL,
		channel_id TEXT NOT NULL,
		last_read_ts TEXT NOT NULL,
		PRIMARY KEY (user_id, channel_id)
	);
	CREATE TABLE alerts (
		fingerprint TEXT PRIMARY KEY,
		alertname TEXT NOT NULL,
		open_thread_ts TEXT NOT NULL DEFAULT '',
		updated_at TIMESTAMP NOT NULL
	);
`

func TestMigrateAndInitDB(t *testing.T) {
	t.Run("空の DB に up を流すと旧 v3 と同じスキーマとデフォルトチャンネルが作られること", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "test.db")
		if err := MigrateUp(dbPath); err != nil {
			t.Fatalf("MigrateUp failed: %v", err)
		}
		// 2回目の MigrateUp (ErrNoChange) も正常に終わること
		if err := MigrateUp(dbPath); err != nil {
			t.Fatalf("second MigrateUp failed: %v", err)
		}

		db, err := InitDB(dbPath)
		if err != nil {
			t.Fatalf("InitDB failed: %v", err)
		}
		defer db.Close()

		// 旧 v3 DDL で作った DB とカラム・インデックス定義を比較する
		legacyPath := filepath.Join(t.TempDir(), "legacy-ref.db")
		legacyConn, err := openSQLiteConn(legacyPath)
		if err != nil {
			t.Fatalf("openSQLiteConn failed: %v", err)
		}
		defer legacyConn.Close()
		if _, err := legacyConn.Exec(legacyV3SchemaDDL); err != nil {
			t.Fatalf("legacy ref ddl failed: %v", err)
		}

		for _, table := range []string{"subscriptions", "channels", "messages", "channel_reads", "alerts"} {
			if !tableExists(t, db, table) {
				t.Errorf("table %s should exist", table)
			}
			gotCols := readTableColumns(t, db.conn, table)
			wantCols := readTableColumns(t, legacyConn, table)
			if !reflect.DeepEqual(gotCols, wantCols) {
				t.Errorf("table %s columns mismatch:\ngot:  %+v\nwant: %+v", table, gotCols, wantCols)
			}
		}
		for _, absent := range []string{"notifications", "schema_migrations"} {
			if tableExists(t, db, absent) {
				t.Errorf("table %s should not exist", absent)
			}
		}
		if !tableExists(t, db, migrationsTable) {
			t.Errorf("table %s should exist", migrationsTable)
		}
		for _, idx := range []string{"idx_messages_channel_thread_ts", "idx_messages_activity"} {
			if !indexExists(t, db.conn, idx) {
				t.Errorf("index %s should exist", idx)
			}
			gotIdx := readIndexColumns(t, db.conn, idx)
			wantIdx := readIndexColumns(t, legacyConn, idx)
			if !reflect.DeepEqual(gotIdx, wantIdx) {
				t.Errorf("index %s columns mismatch: got %v, want %v", idx, gotIdx, wantIdx)
			}
		}

		// デフォルトチャンネルが domain.DefaultChannels と全項目（件数・Topic・Purpose 含む）一致すること
		defaults := domain.DefaultChannels(time.Now())
		var channelCount int
		if err := db.conn.QueryRow(`SELECT COUNT(*) FROM channels`).Scan(&channelCount); err != nil {
			t.Fatalf("count channels failed: %v", err)
		}
		if channelCount != len(defaults) {
			t.Fatalf("expected %d default channels, got %d", len(defaults), channelCount)
		}
		for _, want := range defaults {
			got, err := db.GetChannelByID(want.ID)
			if err != nil {
				t.Fatalf("GetChannelByID(%s) failed: %v", want.ID, err)
			}
			if got.Name != want.Name || got.IsChannel != want.IsChannel || got.IsIM != want.IsIM ||
				got.DMUserID != want.DMUserID || got.Topic != want.Topic || got.Purpose != want.Purpose ||
				got.CreatedAt.IsZero() {
				t.Fatalf("default channel %s mismatch:\ngot:  %+v\nwant: %+v", want.ID, got, want)
			}
		}

		ver, dirty, err := MigrateVersion(dbPath)
		if err != nil || dirty || ver != schemaVersion {
			t.Fatalf("expected version=%d dirty=false, got version=%d dirty=%v err=%v", schemaVersion, ver, dirty, err)
		}
	})

	t.Run("現行の v3 DB に up を流すとデータが残り古い schema_migrations が消えること", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "v3.db")
		conn, err := openSQLiteConn(dbPath)
		if err != nil {
			t.Fatalf("openSQLiteConn failed: %v", err)
		}
		// 旧 init/migrate() が作っていた v3 スキーマと既存データを用意する
		_, err = conn.Exec(legacyV3SchemaDDL + `
			INSERT INTO subscriptions (endpoint, p256dh, auth, created_at, user_id)
			VALUES ('https://push.example/v3', 'p256dh-v3', 'auth-v3', '2026-10-01T00:00:00Z', 'U01ALICE');
			INSERT INTO channels (id, name, is_channel, is_im, dm_user_id, topic, purpose, created_at)
			VALUES ('C05GENERAL', 'general', 1, 0, '', '一般チャット', 'Bot との会話や運用メモ', '2026-10-01T00:00:00Z');
			INSERT INTO messages (channel_id, ts, user_id, username, text, created_at, updated_at)
			VALUES ('C05GENERAL', '1700000000.000100', 'U01ALICE', 'alice', 'existing v3 message', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z');
			INSERT INTO channel_reads (user_id, channel_id, last_read_ts) VALUES ('U01ALICE', 'C05GENERAL', '1700000000.000100');
			INSERT INTO alerts (fingerprint, alertname, open_thread_ts, updated_at)
			VALUES ('fp-v3', 'HighCPU', '1700000000.000100', '2026-10-01T00:00:00Z');
		`)
		conn.Close()
		if err != nil {
			t.Fatalf("v3 setup failed: %v", err)
		}

		if err := MigrateUp(dbPath); err != nil {
			t.Fatalf("MigrateUp on v3 DB failed: %v", err)
		}

		db, err := InitDB(dbPath)
		if err != nil {
			t.Fatalf("InitDB on migrated v3 DB failed: %v", err)
		}
		defer db.Close()

		if tableExists(t, db, "schema_migrations") {
			t.Errorf("legacy schema_migrations table should be dropped")
		}
		if !tableExists(t, db, migrationsTable) {
			t.Errorf("new migrations table %s should exist", migrationsTable)
		}

		ver, dirty, err := MigrateVersion(dbPath)
		if err != nil || dirty || ver != schemaVersion {
			t.Fatalf("expected version=%d dirty=false, got version=%d dirty=%v err=%v", schemaVersion, ver, dirty, err)
		}

		subs := db.ListByUser("U01ALICE")
		if len(subs) != 1 || subs[0].Endpoint != "https://push.example/v3" || subs[0].P256dh != "p256dh-v3" {
			t.Fatalf("subscriptions should be preserved, got %+v", subs)
		}
		msgs, _, err := db.ListChannelMessagesAsc(domain.ChannelGeneral, "", 10)
		if err != nil || len(msgs) != 1 || msgs[0].Text != "existing v3 message" {
			t.Fatalf("messages should be preserved, got %+v (err=%v)", msgs, err)
		}
		st, err := db.GetAlertState("fp-v3")
		if err != nil || st == nil || st.OpenThreadTS != "1700000000.000100" {
			t.Fatalf("alerts should be preserved, got %+v (err=%v)", st, err)
		}
	})

	t.Run("v3 未満の古い DB には MigrateUp せずエラーで止めること", func(t *testing.T) {
		t.Run("schema_migrations が v2", func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "v2.db")
			conn, err := openSQLiteConn(dbPath)
			if err != nil {
				t.Fatalf("openSQLiteConn failed: %v", err)
			}
			_, err = conn.Exec(`
				CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMP NOT NULL);
				INSERT INTO schema_migrations (version, applied_at) VALUES (2, CURRENT_TIMESTAMP);
			`)
			conn.Close()
			if err != nil {
				t.Fatalf("setup failed: %v", err)
			}
			if err := MigrateUp(dbPath); err == nil {
				t.Fatal("expected error when migrating unsupported legacy v2 schema")
			}
		})

		t.Run("notifications テーブルが残る v1", func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "v1.db")
			conn, err := openSQLiteConn(dbPath)
			if err != nil {
				t.Fatalf("openSQLiteConn failed: %v", err)
			}
			_, err = conn.Exec(`
				CREATE TABLE subscriptions (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at DATETIME NOT NULL);
				INSERT INTO subscriptions VALUES ('https://push.example/1', 'p', 'a', '2026-01-01T00:00:00Z');
				CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL, url TEXT, level TEXT NOT NULL, created_at DATETIME NOT NULL);
			`)
			conn.Close()
			if err != nil {
				t.Fatalf("setup failed: %v", err)
			}
			if err := MigrateUp(dbPath); err == nil {
				t.Fatal("expected error when migrating legacy v1 schema with notifications table")
			}
		})
	})

	t.Run("InitDB は未初期化・版が古い・dirty・版のほうが新しい場合にエラーを返すこと", func(t *testing.T) {
		t.Run("未初期化の空 DB", func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "empty.db")
			_, err := InitDB(dbPath)
			if err == nil {
				t.Fatal("expected error for uninitialized DB")
			}
			if !strings.Contains(err.Error(), "migrate up") {
				t.Fatalf("expected error message to mention migrate up, got: %v", err)
			}
		})

		t.Run("版が古い", func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "older.db")
			if err := MigrateUp(dbPath); err != nil {
				t.Fatalf("MigrateUp failed: %v", err)
			}
			conn, err := openSQLiteConn(dbPath)
			if err != nil {
				t.Fatalf("openSQLiteConn failed: %v", err)
			}
			if _, err := conn.Exec(`UPDATE `+migrationsTable+` SET version = ?`, schemaVersion-1); err != nil {
				t.Fatalf("update failed: %v", err)
			}
			conn.Close()

			_, err = InitDB(dbPath)
			if err == nil {
				t.Fatal("expected error for older schema version")
			}
			if !strings.Contains(err.Error(), "migrate up") {
				t.Fatalf("expected error message to mention migrate up, got: %v", err)
			}
		})

		t.Run("dirty 状態", func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "dirty.db")
			if err := MigrateUp(dbPath); err != nil {
				t.Fatalf("MigrateUp failed: %v", err)
			}
			conn, err := openSQLiteConn(dbPath)
			if err != nil {
				t.Fatalf("openSQLiteConn failed: %v", err)
			}
			if _, err := conn.Exec(`UPDATE ` + migrationsTable + ` SET dirty = 1`); err != nil {
				t.Fatalf("update failed: %v", err)
			}
			conn.Close()

			if _, err := InitDB(dbPath); err == nil {
				t.Fatal("expected error for dirty database")
			}
			if err := MigrateUp(dbPath); err == nil {
				t.Fatal("expected MigrateUp to fail on dirty database")
			}
		})

		t.Run("DB の版がバイナリより新しい", func(t *testing.T) {
			dbPath := filepath.Join(t.TempDir(), "newer.db")
			if err := MigrateUp(dbPath); err != nil {
				t.Fatalf("MigrateUp failed: %v", err)
			}
			conn, err := openSQLiteConn(dbPath)
			if err != nil {
				t.Fatalf("openSQLiteConn failed: %v", err)
			}
			if _, err := conn.Exec(`UPDATE `+migrationsTable+` SET version = ?`, schemaVersion+1); err != nil {
				t.Fatalf("update failed: %v", err)
			}
			conn.Close()

			if _, err := InitDB(dbPath); err == nil {
				t.Fatal("expected error for a newer schema version")
			}
		})
	})

	t.Run("up -> down -> up が通ること", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "roundtrip.db")
		if err := MigrateUp(dbPath); err != nil {
			t.Fatalf("first MigrateUp failed: %v", err)
		}
		if err := MigrateDown(dbPath); err != nil {
			t.Fatalf("MigrateDown failed: %v", err)
		}

		// down 後はテーブルが消えていること
		conn, err := openSQLiteConn(dbPath)
		if err != nil {
			t.Fatalf("openSQLiteConn failed: %v", err)
		}
		for _, tbl := range []string{"subscriptions", "channels", "messages", "channel_reads", "alerts"} {
			exists, err := tableExistsConn(conn, tbl)
			if err != nil || exists {
				t.Fatalf("table %s should be dropped after down (exists=%v, err=%v)", tbl, exists, err)
			}
		}
		conn.Close()

		// down 後は InitDB がエラーになること
		if _, err := InitDB(dbPath); err == nil {
			t.Fatal("expected InitDB to fail after down")
		}

		// 再 up で復旧し、InitDB が通ること
		if err := MigrateUp(dbPath); err != nil {
			t.Fatalf("second MigrateUp failed: %v", err)
		}
		db, err := InitDB(dbPath)
		if err != nil {
			t.Fatalf("InitDB after second up failed: %v", err)
		}
		db.Close()
	})

	t.Run("同じ版の DB は再起動してもデータを維持すること", func(t *testing.T) {
		dbPath := filepath.Join(t.TempDir(), "keep.db")
		if err := MigrateUp(dbPath); err != nil {
			t.Fatalf("MigrateUp failed: %v", err)
		}
		db, err := InitDB(dbPath)
		if err != nil {
			t.Fatalf("InitDB failed: %v", err)
		}
		if _, err := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelGeneral, Username: "a", Text: "keep me"}); err != nil {
			t.Fatalf("CreateMessage failed: %v", err)
		}
		db.Close()

		db, err = InitDB(dbPath)
		if err != nil {
			t.Fatalf("re-InitDB failed: %v", err)
		}
		defer db.Close()
		msgs, _, err := db.ListChannelMessagesAsc(domain.ChannelGeneral, "", 10)
		if err != nil || len(msgs) != 1 {
			t.Fatalf("messages should survive restart, got %d (err=%v)", len(msgs), err)
		}
	})

	t.Run("読み取り専用の場合はエラーになること", func(t *testing.T) {
		tmpDir := t.TempDir()
		dbPath := filepath.Join(tmpDir, "test_readonly.db")

		if err := MigrateUp(dbPath); err != nil {
			t.Fatalf("setup MigrateUp failed: %v", err)
		}
		db, err := InitDB(dbPath)
		if err != nil {
			t.Fatalf("setup InitDB failed: %v", err)
		}
		db.Close()

		if err := os.Chmod(dbPath, 0400); err != nil {
			t.Fatalf("chmod db failed: %v", err)
		}
		if err := os.Chmod(tmpDir, 0500); err != nil {
			t.Fatalf("chmod dir failed: %v", err)
		}
		t.Cleanup(func() {
			_ = os.Chmod(tmpDir, 0700)
			_ = os.Chmod(dbPath, 0600)
		})

		_, err = InitDB(dbPath)
		if err == nil {
			t.Fatalf("expected error for readonly DB, got nil")
		}
	})
}

func TestAlertState(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "alerts.db")
	if err := MigrateUp(dbPath); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	db, err := InitDB(dbPath)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	defer db.Close()

	if st, err := db.GetAlertState("fp-1"); err != nil || st != nil {
		t.Fatalf("unknown fingerprint should return nil, got %+v (err=%v)", st, err)
	}
	if err := db.SetAlertOpenThread("fp-1", "HighCPU", "1700000000.000001"); err != nil {
		t.Fatalf("SetAlertOpenThread failed: %v", err)
	}
	if err := db.SetAlertOpenThread("fp-2", "DiskFull", ""); err != nil {
		t.Fatalf("SetAlertOpenThread failed: %v", err)
	}
	open, err := db.ListOpenAlerts()
	if err != nil || len(open) != 1 || open[0].Fingerprint != "fp-1" || open[0].OpenThreadTS != "1700000000.000001" {
		t.Fatalf("expected only fp-1 to be open, got %+v (err=%v)", open, err)
	}
	if err := db.SetAlertOpenThread("fp-1", "HighCPU", ""); err != nil {
		t.Fatalf("closing failed: %v", err)
	}
	st, err := db.GetAlertState("fp-1")
	if err != nil || st == nil || st.OpenThreadTS != "" {
		t.Fatalf("expected fp-1 closed, got %+v (err=%v)", st, err)
	}
}
