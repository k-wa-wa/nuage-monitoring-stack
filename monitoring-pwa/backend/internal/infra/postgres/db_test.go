package postgres

import (
	"database/sql"
	"strings"
	"testing"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/dbmigrate"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgrestest"
)

func tableExists(t *testing.T, conn *sql.DB, name string) bool {
	t.Helper()
	var exists bool
	err := conn.QueryRow(
		`SELECT EXISTS (
			SELECT 1 FROM information_schema.tables
			WHERE table_schema = current_schema() AND table_name = $1
		)`,
		name,
	).Scan(&exists)
	if err != nil {
		t.Fatalf("information_schema.tables query failed: %v", err)
	}
	return exists
}

func indexExists(t *testing.T, conn *sql.DB, name string) bool {
	t.Helper()
	var exists bool
	err := conn.QueryRow(
		`SELECT EXISTS (
			SELECT 1 FROM pg_indexes
			WHERE schemaname = current_schema() AND indexname = $1
		)`,
		name,
	).Scan(&exists)
	if err != nil {
		t.Fatalf("pg_indexes query failed: %v", err)
	}
	return exists
}

func columnDataType(t *testing.T, conn *sql.DB, table, column string) string {
	t.Helper()
	var dataType string
	err := conn.QueryRow(
		`SELECT data_type FROM information_schema.columns
		 WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2`,
		table, column,
	).Scan(&dataType)
	if err != nil {
		t.Fatalf("column %s.%s query failed: %v", table, column, err)
	}
	return dataType
}

func TestMigrateAndInitDB(t *testing.T) {
	t.Run("空の DB に up を流すと Postgres スキーマとデフォルトチャンネルが作られること", func(t *testing.T) {
		dsn := postgrestest.CreateTestDSN(t)
		if err := MigrateUp(dsn); err != nil {
			t.Fatalf("MigrateUp failed: %v", err)
		}
		// 2回目の MigrateUp (ErrNoChange) も正常に終わること
		if err := MigrateUp(dsn); err != nil {
			t.Fatalf("second MigrateUp failed: %v", err)
		}

		db, err := InitDB(dsn)
		if err != nil {
			t.Fatalf("InitDB failed: %v", err)
		}
		defer db.Close()

		for _, table := range []string{"subscriptions", "channels", "messages", "channel_reads", "alerts", dbmigrate.MigrationsTable} {
			if !tableExists(t, db.conn, table) {
				t.Errorf("table %s should exist", table)
			}
		}
		for _, idx := range []string{"idx_messages_channel_thread_ts", "idx_messages_activity"} {
			if !indexExists(t, db.conn, idx) {
				t.Errorf("index %s should exist", idx)
			}
		}

		// Postgres 固有の型を確認する
		if dt := columnDataType(t, db.conn, "messages", "id"); dt != "bigint" {
			t.Errorf("messages.id data_type = %q, want bigint", dt)
		}
		if dt := columnDataType(t, db.conn, "channels", "is_channel"); dt != "boolean" {
			t.Errorf("channels.is_channel data_type = %q, want boolean", dt)
		}
		if dt := columnDataType(t, db.conn, "messages", "created_at"); dt != "timestamp with time zone" {
			t.Errorf("messages.created_at data_type = %q, want timestamp with time zone", dt)
		}

		// デフォルトチャンネルが domain.DefaultChannels と全項目一致すること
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

		ver, dirty, err := MigrateVersion(dsn)
		if err != nil || dirty || ver != dbmigrate.SchemaVersion {
			t.Fatalf("expected version=%d dirty=false, got version=%d dirty=%v err=%v", dbmigrate.SchemaVersion, ver, dirty, err)
		}
	})

	t.Run("InitDB は未初期化・版が古い・dirty・版のほうが新しい場合にエラーを返すこと", func(t *testing.T) {
		t.Run("未初期化の空 DB", func(t *testing.T) {
			dsn := postgrestest.CreateTestDSN(t)
			_, err := InitDB(dsn)
			if err == nil {
				t.Fatal("expected error for uninitialized DB")
			}
			if !strings.Contains(err.Error(), "migrate up") {
				t.Fatalf("expected error message to mention migrate up, got: %v", err)
			}
		})

		t.Run("版が古い", func(t *testing.T) {
			dsn := postgrestest.CreateTestDSN(t)
			if err := MigrateUp(dsn); err != nil {
				t.Fatalf("MigrateUp failed: %v", err)
			}
			conn, err := dbmigrate.OpenConn(dsn)
			if err != nil {
				t.Fatalf("OpenConn failed: %v", err)
			}
			if _, err := conn.Exec(`UPDATE `+dbmigrate.MigrationsTable+` SET version = $1`, dbmigrate.SchemaVersion-1); err != nil {
				t.Fatalf("update failed: %v", err)
			}
			conn.Close()

			_, err = InitDB(dsn)
			if err == nil {
				t.Fatal("expected error for older schema version")
			}
			if !strings.Contains(err.Error(), "migrate up") {
				t.Fatalf("expected error message to mention migrate up, got: %v", err)
			}
		})

		t.Run("dirty 状態", func(t *testing.T) {
			dsn := postgrestest.CreateTestDSN(t)
			if err := MigrateUp(dsn); err != nil {
				t.Fatalf("MigrateUp failed: %v", err)
			}
			conn, err := dbmigrate.OpenConn(dsn)
			if err != nil {
				t.Fatalf("OpenConn failed: %v", err)
			}
			if _, err := conn.Exec(`UPDATE ` + dbmigrate.MigrationsTable + ` SET dirty = TRUE`); err != nil {
				t.Fatalf("update failed: %v", err)
			}
			conn.Close()

			if _, err := InitDB(dsn); err == nil {
				t.Fatal("expected error for dirty database")
			}
			if err := MigrateUp(dsn); err == nil {
				t.Fatal("expected MigrateUp to fail on dirty database")
			}
		})

		t.Run("DB の版がバイナリより新しい", func(t *testing.T) {
			dsn := postgrestest.CreateTestDSN(t)
			if err := MigrateUp(dsn); err != nil {
				t.Fatalf("MigrateUp failed: %v", err)
			}
			conn, err := dbmigrate.OpenConn(dsn)
			if err != nil {
				t.Fatalf("OpenConn failed: %v", err)
			}
			if _, err := conn.Exec(`UPDATE `+dbmigrate.MigrationsTable+` SET version = $1`, dbmigrate.SchemaVersion+1); err != nil {
				t.Fatalf("update failed: %v", err)
			}
			conn.Close()

			if _, err := InitDB(dsn); err == nil {
				t.Fatal("expected error for a newer schema version")
			}
		})
	})

	t.Run("up -> down -> up が通ること", func(t *testing.T) {
		dsn := postgrestest.CreateTestDSN(t)
		if err := MigrateUp(dsn); err != nil {
			t.Fatalf("first MigrateUp failed: %v", err)
		}
		if err := MigrateDown(dsn); err != nil {
			t.Fatalf("MigrateDown failed: %v", err)
		}

		// down 後はテーブルが消えていること
		conn, err := dbmigrate.OpenConn(dsn)
		if err != nil {
			t.Fatalf("OpenConn failed: %v", err)
		}
		for _, tbl := range []string{"subscriptions", "channels", "messages", "channel_reads", "alerts"} {
			if tableExists(t, conn, tbl) {
				t.Fatalf("table %s should be dropped after down", tbl)
			}
		}
		conn.Close()

		// down 後は InitDB がエラーになること
		if _, err := InitDB(dsn); err == nil {
			t.Fatal("expected InitDB to fail after down")
		}

		// 再 up で復旧し、InitDB が通ること
		if err := MigrateUp(dsn); err != nil {
			t.Fatalf("second MigrateUp failed: %v", err)
		}
		db, err := InitDB(dsn)
		if err != nil {
			t.Fatalf("InitDB after second up failed: %v", err)
		}
		db.Close()
	})

	t.Run("同じ版の DB は再接続してもデータを維持すること", func(t *testing.T) {
		dsn := postgrestest.CreateTestDSN(t)
		if err := MigrateUp(dsn); err != nil {
			t.Fatalf("MigrateUp failed: %v", err)
		}
		db, err := InitDB(dsn)
		if err != nil {
			t.Fatalf("InitDB failed: %v", err)
		}
		if _, err := db.CreateMessage(domain.CreateMessageParams{ChannelID: domain.ChannelGeneral, Username: "a", Text: "keep me"}); err != nil {
			t.Fatalf("CreateMessage failed: %v", err)
		}
		db.Close()

		db, err = InitDB(dsn)
		if err != nil {
			t.Fatalf("re-InitDB failed: %v", err)
		}
		defer db.Close()
		msgs, _, err := db.ListChannelMessagesAsc(domain.ChannelGeneral, "", 10)
		if err != nil || len(msgs) != 1 {
			t.Fatalf("messages should survive reconnect, got %d (err=%v)", len(msgs), err)
		}
	})
}

func TestAlertState(t *testing.T) {
	dsn := postgrestest.CreateTestDSN(t)
	if err := MigrateUp(dsn); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	db, err := InitDB(dsn)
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
