package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

func TestLoadConfigValidation(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("test-passphrase"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("bcrypt failed: %v", err)
	}
	usersJSON, _ := json.Marshal([]UserConfig{
		{
			ID:             "U01TEST",
			DisplayName:    "Tester",
			PassphraseHash: string(hash),
		},
	})

	writeAppsYAML := func(t *testing.T, content string) string {
		t.Helper()
		p := filepath.Join(t.TempDir(), "slack-apps.yaml")
		if err := os.WriteFile(p, []byte(content), 0600); err != nil {
			t.Fatalf("write slack-apps.yaml failed: %v", err)
		}
		return p
	}

	validYAML := `apps:
  - id: A01NUAGE
    name: nuage-bot
    auth:
      spiffe_id: spiffe://nuage/host/atelier/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: nuage-bot
`

	setValidEnv := func(t *testing.T, yamlContent string) {
		t.Helper()
		t.Setenv("POSTGRES_DSN", "postgres://user:pass@localhost:5432/monitoring_pwa?sslmode=disable")
		t.Setenv("VAPID_PUBLIC_KEY", "pub-key")
		t.Setenv("VAPID_PRIVATE_KEY", "priv-key")
		t.Setenv("COOKIE_SIGNING_KEY", strings.Repeat("a", 32))
		t.Setenv("USERS_JSON", string(usersJSON))
		t.Setenv("SPIFFE_JWKS_URL", "http://spiffe-oidc-discovery-provider.spire.svc.cluster.local/keys")
		t.Setenv("SPIFFE_JWT_AUDIENCE", "monitoring-pwa")
		if yamlContent != "" {
			t.Setenv("SLACK_APPS_CONFIG_PATH", writeAppsYAML(t, yamlContent))
		} else {
			t.Setenv("SLACK_APPS_CONFIG_PATH", "")
		}
	}

	t.Run("すべての設定が揃っていれば正常に読み込めること", func(t *testing.T) {
		setValidEnv(t, validYAML)
		cfg, err := Load()
		if err != nil {
			t.Fatalf("expected nil error, got %v", err)
		}
		if len(cfg.Users) != 1 || cfg.Users[0].ID != "U01TEST" {
			t.Fatalf("unexpected users: %+v", cfg.Users)
		}
		if len(cfg.SlackApps) != 1 {
			t.Fatalf("unexpected slack apps count: %d", len(cfg.SlackApps))
		}
		app := cfg.SlackApps[0]
		if app.ID != "A01NUAGE" || app.Name != "nuage-bot" ||
			app.Auth.SPIFFEID != "spiffe://nuage/host/atelier/bot" ||
			app.BotUser.UserID != "U01BOT" || app.BotUser.BotID != "B01BOT" || app.BotUser.DisplayName != "nuage-bot" {
			t.Fatalf("unexpected slack app: %+v", app)
		}
	})

	t.Run("SLACK_APPS_CONFIG_PATH 未設定および apps 空配列は 0 件起動を許容し SPIFFE 未設定も許容すること", func(t *testing.T) {
		for _, tc := range []struct {
			name string
			yaml string
		}{
			{name: "環境変数未設定", yaml: ""},
			{name: "appsが空配列", yaml: "apps: []\n"},
			{name: "空ファイル", yaml: "\n"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				setValidEnv(t, tc.yaml)
				t.Setenv("SPIFFE_JWKS_URL", "")
				t.Setenv("SPIFFE_JWT_AUDIENCE", "")
				cfg, err := Load()
				if err != nil {
					t.Fatalf("expected 0-app startup to succeed, got %v", err)
				}
				if len(cfg.SlackApps) != 0 {
					t.Fatalf("expected 0 slack apps, got %+v", cfg.SlackApps)
				}
			})
		}
	})

	t.Run("SLACK_APPS_CONFIG_PATH が存在しないファイルを指す場合はエラーになること", func(t *testing.T) {
		setValidEnv(t, "")
		t.Setenv("SLACK_APPS_CONFIG_PATH", filepath.Join(t.TempDir(), "missing.yaml"))
		if _, err := Load(); err == nil {
			t.Fatal("expected error for missing SLACK_APPS_CONFIG_PATH file")
		}
	})

	t.Run("spiffe_id の $(POD_NAMESPACE) が環境変数から展開され、未設定時はエラーになること", func(t *testing.T) {
		nsYAML := `apps:
  - id: A02ECHOBOT
    name: echo-bot
    auth:
      spiffe_id: spiffe://nuage/ns/$(POD_NAMESPACE)/sa/echo-bot
    bot_user:
      user_id: U02ECHOBOT
      bot_id: B02ECHOBOT
      display_name: Echo Bot
`
		setValidEnv(t, nsYAML)
		t.Setenv("POD_NAMESPACE", "nuage-monitoring-stack-pr-42")
		cfg, err := Load()
		if err != nil {
			t.Fatalf("expected nil error with POD_NAMESPACE set, got %v", err)
		}
		if cfg.SlackApps[0].Auth.SPIFFEID != "spiffe://nuage/ns/nuage-monitoring-stack-pr-42/sa/echo-bot" {
			t.Fatalf("unexpected expanded spiffe_id: %q", cfg.SlackApps[0].Auth.SPIFFEID)
		}

		setValidEnv(t, nsYAML)
		t.Setenv("POD_NAMESPACE", "")
		if _, err := Load(); err == nil {
			t.Fatal("expected error when POD_NAMESPACE is empty")
		}
	})

	t.Run("POD_NAMESPACE 以外の環境変数参照は拒否され秘密値がエラー文に出ないこと", func(t *testing.T) {
		secretYAML := `apps:
  - id: A01NUAGE
    name: nuage-bot
    auth:
      spiffe_id: spiffe://nuage/$(COOKIE_SIGNING_KEY)
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: nuage-bot
`
		setValidEnv(t, secretYAML)
		secretVal := "super-secret-cookie-signing-key-value!"
		t.Setenv("COOKIE_SIGNING_KEY", secretVal)
		_, err := Load()
		if err == nil {
			t.Fatal("expected error for disallowed env var reference")
		}
		if strings.Contains(err.Error(), secretVal) {
			t.Fatalf("error message leaked secret env value: %v", err)
		}
	})

	t.Run("name に bot を使っても予約名エラーにならないこと", func(t *testing.T) {
		botNameYAML := `apps:
  - id: A01BOT
    name: bot
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Generic Bot
`
		setValidEnv(t, botNameYAML)
		if _, err := Load(); err != nil {
			t.Fatalf("expected 'bot' name to be allowed, got %v", err)
		}
	})

	t.Run("ALERT_RECONCILE は既定で on、off で止まり、それ以外はエラーになること", func(t *testing.T) {
		setValidEnv(t, validYAML)
		cfg, err := Load()
		if err != nil || !cfg.AlertReconcile {
			t.Fatalf("expected reconcile on by default, got %v (err=%v)", cfg.AlertReconcile, err)
		}
		t.Setenv("ALERT_RECONCILE", "off")
		if cfg, err := Load(); err != nil || cfg.AlertReconcile {
			t.Fatalf("expected reconcile off, got %v (err=%v)", cfg.AlertReconcile, err)
		}
		t.Setenv("ALERT_RECONCILE", "false")
		if _, err := Load(); err == nil {
			t.Fatal("expected error for unknown ALERT_RECONCILE value")
		}
	})

	t.Run("DB_AUTO_MIGRATE は既定で false、true で有効、不正値はエラーになること", func(t *testing.T) {
		setValidEnv(t, validYAML)
		cfg, err := Load()
		if err != nil || cfg.DBAutoMigrate {
			t.Fatalf("expected DBAutoMigrate false by default, got %v (err=%v)", cfg.DBAutoMigrate, err)
		}
		t.Setenv("DB_AUTO_MIGRATE", "true")
		if cfg, err := Load(); err != nil || !cfg.DBAutoMigrate {
			t.Fatalf("expected DBAutoMigrate true, got %v (err=%v)", cfg.DBAutoMigrate, err)
		}
		t.Setenv("DB_AUTO_MIGRATE", "invalid")
		if _, err := Load(); err == nil {
			t.Fatal("expected error for invalid DB_AUTO_MIGRATE value")
		}
	})

	t.Run("POSTGRES_DSN が欠落または不正な場合は既定値へフォールバックせずエラーになること", func(t *testing.T) {
		for _, bad := range []string{"", "   ", "sqlite:///data/db", "./monitoring-pwa.db", "postgres://", "http://localhost:5432/db"} {
			setValidEnv(t, validYAML)
			t.Setenv("POSTGRES_DSN", bad)
			if _, err := Load(); err == nil {
				t.Fatalf("expected error for invalid POSTGRES_DSN %q", bad)
			}
			if _, err := LoadPostgresDSN(); err == nil {
				t.Fatalf("expected LoadPostgresDSN error for invalid POSTGRES_DSN %q", bad)
			}
		}

		t.Setenv("POSTGRES_DSN", "postgres://u:supersecret%zz@h/db")
		if _, err := Load(); err == nil || strings.Contains(err.Error(), "supersecret") {
			t.Fatalf("expected error without leaking password, got %v", err)
		}
		if _, err := LoadPostgresDSN(); err == nil || strings.Contains(err.Error(), "supersecret") {
			t.Fatalf("expected LoadPostgresDSN error without leaking password, got %v", err)
		}

		t.Setenv("POSTGRES_DSN", "postgresql://user:pass@postgres:5432/monitoring_pwa?sslmode=disable")
		got, err := LoadPostgresDSN()
		if err != nil || got != "postgresql://user:pass@postgres:5432/monitoring_pwa?sslmode=disable" {
			t.Fatalf("expected valid DSN from LoadPostgresDSN, got %q (err=%v)", got, err)
		}
	})

	t.Run("RUN_MODE は既定で all、api/batch を許容し、不正値や batch+off でエラーになること", func(t *testing.T) {
		setValidEnv(t, validYAML)
		cfg, err := Load()
		if err != nil || cfg.RunMode != RunModeAll {
			t.Fatalf("expected RUN_MODE=all by default, got %q (err=%v)", cfg.RunMode, err)
		}
		for _, mode := range []string{RunModeAll, RunModeAPI, RunModeBatch} {
			setValidEnv(t, validYAML)
			t.Setenv("RUN_MODE", mode)
			if cfg, err := Load(); err != nil || cfg.RunMode != mode {
				t.Fatalf("expected RUN_MODE=%s to succeed, got %q (err=%v)", mode, cfg.RunMode, err)
			}
		}
		setValidEnv(t, validYAML)
		t.Setenv("RUN_MODE", "worker")
		if _, err := Load(); err == nil {
			t.Fatal("expected error for invalid RUN_MODE")
		}
		setValidEnv(t, validYAML)
		t.Setenv("RUN_MODE", RunModeBatch)
		t.Setenv("ALERT_RECONCILE", "off")
		if _, err := Load(); err == nil {
			t.Fatal("expected error for RUN_MODE=batch with ALERT_RECONCILE=off")
		}
	})

	t.Run("署名鍵が欠落または短い場合はエラーになること", func(t *testing.T) {
		setValidEnv(t, validYAML)
		t.Setenv("COOKIE_SIGNING_KEY", "short")
		if _, err := Load(); err == nil {
			t.Fatal("expected error for short COOKIE_SIGNING_KEY")
		}
	})

	t.Run("ユーザー定義が無い場合はエラーになること", func(t *testing.T) {
		setValidEnv(t, validYAML)
		t.Setenv("USERS_JSON", "")
		if _, err := Load(); err == nil {
			t.Fatal("expected error for empty USERS_JSON")
		}
	})

	t.Run("apps が 1 件以上のときは SPIFFE_JWKS_URL や SPIFFE_JWT_AUDIENCE の欠落・不正でエラーになること", func(t *testing.T) {
		for _, badURL := range []string{"", "not-a-url", "ftp://example.com/keys", "http:///keys"} {
			setValidEnv(t, validYAML)
			t.Setenv("SPIFFE_JWKS_URL", badURL)
			if _, err := Load(); err == nil {
				t.Fatalf("expected error for invalid SPIFFE_JWKS_URL %q", badURL)
			}
		}

		setValidEnv(t, validYAML)
		t.Setenv("SPIFFE_JWT_AUDIENCE", "   ")
		if _, err := Load(); err == nil {
			t.Fatal("expected error for empty SPIFFE_JWT_AUDIENCE")
		}
	})

	t.Run("YAML スキーマおよび検証ルールに反する場合はエラーになること", func(t *testing.T) {
		cases := []struct {
			name string
			yaml string
		}{
			{
				name: "不正YAML",
				yaml: "apps: [",
			},
			{
				name: "未知フィールド(is_default)",
				yaml: `apps:
  - id: A01NUAGE
    name: nuage-bot
    is_default: true
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: nuage-bot
`,
			},
			{
				name: "未知トップレベルフィールド",
				yaml: `unknown_key: 1
apps: []
`,
			},
			{
				name: "idがA始まりでない",
				yaml: `apps:
  - id: B01NUAGE
    name: nuage-bot
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: nuage-bot
`,
			},
			{
				name: "id重複",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/a
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Bot A
  - id: A01NUAGE
    name: bot-b
    auth:
      spiffe_id: spiffe://nuage/b
    bot_user:
      user_id: U02BOT
      bot_id: B02BOT
      display_name: Bot B
`,
			},
			{
				name: "spiffe_idがspiffe://でない",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: https://example.com
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Bot A
`,
			},
			{
				name: "spiffe_idがspiffe://のみ",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Bot A
`,
			},
			{
				name: "spiffe_idに前後空白がある",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: " spiffe://nuage/bot "
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Bot A
`,
			},
			{
				name: "user_idがU始まりでない",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: X01BOT
      bot_id: B01BOT
      display_name: Bot A
`,
			},
			{
				name: "user_idに小文字が含まれる",
				yaml: `apps:
  - id: A01NUAGE
    name: echo-bot
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: Uecho
      bot_id: B01BOT
      display_name: Echo
`,
			},
			{
				name: "bot_idがB始まりでない",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: X01BOT
      display_name: Bot A
`,
			},
			{
				name: "bot_idに小文字が含まれる",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: Becho
      display_name: Bot A
`,
			},
			{
				name: "nameが空",
				yaml: `apps:
  - id: A01NUAGE
    name: " "
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Bot A
`,
			},
			{
				name: "nameに空白や記号が含まれる",
				yaml: `apps:
  - id: A01NUAGE
    name: "echo bot"
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Echo Bot
`,
			},
			{
				name: "予約名nuage-notify",
				yaml: `apps:
  - id: A01NUAGE
    name: nuage-notify
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Notify
`,
			},
			{
				name: "display_nameが空",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: "   "
`,
			},
			{
				name: "システム予約user_idと衝突",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U00SYSTEM
      bot_id: B01BOT
      display_name: Bot A
`,
			},
			{
				name: "システム予約bot_idと衝突",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B00SYSTEM
      display_name: Bot A
`,
			},
			{
				name: "人間ユーザーIDと衝突",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01TEST
      bot_id: B01BOT
      display_name: Bot A
`,
			},
			{
				name: "spiffe_id重複",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Bot A
  - id: A02NUAGE
    name: bot-b
    auth:
      spiffe_id: spiffe://nuage/bot
    bot_user:
      user_id: U02BOT
      bot_id: B02BOT
      display_name: Bot B
`,
			},
			{
				name: "user_id重複",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/a
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Bot A
  - id: A02NUAGE
    name: bot-b
    auth:
      spiffe_id: spiffe://nuage/b
    bot_user:
      user_id: U01BOT
      bot_id: B02BOT
      display_name: Bot B
`,
			},
			{
				name: "bot_id重複",
				yaml: `apps:
  - id: A01NUAGE
    name: bot-a
    auth:
      spiffe_id: spiffe://nuage/a
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Bot A
  - id: A02NUAGE
    name: bot-b
    auth:
      spiffe_id: spiffe://nuage/b
    bot_user:
      user_id: U02BOT
      bot_id: B01BOT
      display_name: Bot B
`,
			},
			{
				name: "nameの大文字小文字重複",
				yaml: `apps:
  - id: A01NUAGE
    name: Echo-Bot
    auth:
      spiffe_id: spiffe://nuage/a
    bot_user:
      user_id: U01BOT
      bot_id: B01BOT
      display_name: Echo Bot
  - id: A02NUAGE
    name: echo-bot
    auth:
      spiffe_id: spiffe://nuage/b
    bot_user:
      user_id: U02BOT
      bot_id: B02BOT
      display_name: echo-bot
`,
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				setValidEnv(t, tc.yaml)
				if _, err := Load(); err == nil {
					t.Fatalf("expected error for SLACK_APPS_CONFIG_PATH case %s", tc.name)
				}
			})
		}
	})

	t.Run("不正なbcryptハッシュやID形式はエラーになること", func(t *testing.T) {
		setValidEnv(t, validYAML)
		badUsers, _ := json.Marshal([]UserConfig{
			{ID: "X01BAD", DisplayName: "Bad", PassphraseHash: "not-a-bcrypt-hash"},
		})
		t.Setenv("USERS_JSON", string(badUsers))
		if _, err := Load(); err == nil {
			t.Fatal("expected error for invalid user id and hash")
		}
	})
}
