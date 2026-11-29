package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"

	"golang.org/x/crypto/bcrypt"
)

const (
	reservedSystemBotUserID = "U00SYSTEM"
	reservedSystemBotID     = "B00SYSTEM"

	RunModeAll   = "all"
	RunModeAPI   = "api"
	RunModeBatch = "batch"
)

// UserConfig は SOPS 等で宣言される人間ユーザーの定義である。
type UserConfig struct {
	ID             string `json:"id"`
	Name           string `json:"name,omitempty"`
	DisplayName    string `json:"display_name"`
	PassphraseHash string `json:"passphrase_hash"`
}

// EffectiveName は Slack 互換の username 相当（小文字識別子）を返す。
func (u UserConfig) EffectiveName() string {
	if strings.TrimSpace(u.Name) != "" {
		return strings.TrimSpace(u.Name)
	}
	return strings.ToLower(strings.TrimSpace(u.DisplayName))
}

// Config はアプリケーションの設定情報を保持する構造体である。
type Config struct {
	Port            string
	VAPIDPublicKey  string
	VAPIDPrivateKey string
	VAPIDSubject    string
	PostgresDSN     string
	// DBAutoMigrate はサーバー起動時に未適用のマイグレーションを自動適用するか (DB_AUTO_MIGRATE=true|false、既定は false)。
	// 本番マニフェストでは使わず、initContainer (`server migrate up`) を使う。ローカル開発・テスト向け。
	DBAutoMigrate   bool
	AlertmanagerURL string
	// AlertReconcile は Alertmanager との突き合わせを行うか (ALERT_RECONCILE=on|off、既定は on)。
	// preview は NetworkPolicy で本番の Alertmanager へ通れないため off にする。
	AlertReconcile    bool
	RunMode           string
	CookieSigningKey  string
	Users             []UserConfig
	SPIFFEJWKSURL     string
	SPIFFEJWTAudience string
	SlackApps         []SlackAppConfig
}

// LoadPostgresDSN は POSTGRES_DSN 環境変数を読み込み、形式を検証して返す。
// migrate サブコマンドなど、秘密情報を必要としない処理からも利用する。
func LoadPostgresDSN() (string, error) {
	dsn := strings.TrimSpace(os.Getenv("POSTGRES_DSN"))
	if err := validatePostgresDSN(dsn); err != nil {
		return "", err
	}
	return dsn, nil
}

func validatePostgresDSN(raw string) error {
	dsn := strings.TrimSpace(raw)
	if dsn == "" {
		return errors.New("POSTGRES_DSN の設定が必須である")
	}
	u, err := url.Parse(dsn)
	if err != nil {
		var uerr *url.Error
		if errors.As(err, &uerr) && uerr.Err != nil {
			return fmt.Errorf("POSTGRES_DSN が不正である: %v", uerr.Err)
		}
		return errors.New("POSTGRES_DSN が不正である")
	}
	scheme := strings.ToLower(u.Scheme)
	if (scheme != "postgres" && scheme != "postgresql") || strings.TrimSpace(u.Host) == "" {
		return errors.New("POSTGRES_DSN は postgres:// または postgresql:// で始まる有効な接続 URL である必要がある")
	}
	return nil
}

// Load は環境変数および設定ファイルから設定情報をロードする。
// 必須の秘密情報・DB 設定およびアプリ 1 件以上登録時の SPIFFE 設定についてはデフォルト値へフォールバックしない。
func Load() (Config, error) {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	dbAutoMigrate := false
	switch strings.ToLower(strings.TrimSpace(os.Getenv("DB_AUTO_MIGRATE"))) {
	case "", "false", "0", "off":
	case "true", "1", "on":
		dbAutoMigrate = true
	default:
		return Config{}, fmt.Errorf("DB_AUTO_MIGRATE は true か false で指定する (%q は使えない)", os.Getenv("DB_AUTO_MIGRATE"))
	}

	alertReconcile := true
	switch v := strings.TrimSpace(os.Getenv("ALERT_RECONCILE")); v {
	case "", "on":
	case "off":
		alertReconcile = false
	default:
		return Config{}, fmt.Errorf("ALERT_RECONCILE は on か off で指定する (%q は使えない)", v)
	}

	alertmanagerURL := strings.TrimSpace(os.Getenv("ALERTMANAGER_URL"))
	if alertmanagerURL == "" {
		alertmanagerURL = "http://vmalertmanager-vm:9093"
	}

	runMode := strings.TrimSpace(os.Getenv("RUN_MODE"))
	if runMode == "" {
		runMode = RunModeAll
	}

	cfg := Config{
		Port:              port,
		VAPIDPublicKey:    strings.TrimSpace(os.Getenv("VAPID_PUBLIC_KEY")),
		VAPIDPrivateKey:   strings.TrimSpace(os.Getenv("VAPID_PRIVATE_KEY")),
		VAPIDSubject:      strings.TrimSpace(os.Getenv("VAPID_SUBJECT")),
		PostgresDSN:       strings.TrimSpace(os.Getenv("POSTGRES_DSN")),
		DBAutoMigrate:     dbAutoMigrate,
		AlertmanagerURL:   alertmanagerURL,
		AlertReconcile:    alertReconcile,
		RunMode:           runMode,
		CookieSigningKey:  strings.TrimSpace(os.Getenv("COOKIE_SIGNING_KEY")),
		SPIFFEJWKSURL:     strings.TrimSpace(os.Getenv("SPIFFE_JWKS_URL")),
		SPIFFEJWTAudience: strings.TrimSpace(os.Getenv("SPIFFE_JWT_AUDIENCE")),
	}

	usersRaw := strings.TrimSpace(os.Getenv("USERS_JSON"))
	if usersRaw != "" {
		var users []UserConfig
		if err := json.Unmarshal([]byte(usersRaw), &users); err != nil {
			return Config{}, fmt.Errorf("USERS_JSON の JSON パースに失敗した: %w", err)
		}
		cfg.Users = users
	}

	slackAppsPath := strings.TrimSpace(os.Getenv("SLACK_APPS_CONFIG_PATH"))
	if slackAppsPath != "" {
		apps, err := loadSlackAppsFile(slackAppsPath)
		if err != nil {
			return Config{}, err
		}
		cfg.SlackApps = apps
	}

	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}

	return cfg, nil
}

// Validate は起動に必要な秘密情報・DB 設定・ユーザー定義・アプリ定義・SPIFFE 設定が揃っているか検証する。
func (c Config) Validate() error {
	var errs []string

	if err := validatePostgresDSN(c.PostgresDSN); err != nil {
		errs = append(errs, err.Error())
	}
	if c.VAPIDPublicKey == "" || c.VAPIDPrivateKey == "" {
		errs = append(errs, "VAPID_PUBLIC_KEY と VAPID_PRIVATE_KEY の設定が必須である")
	}
	if len(c.CookieSigningKey) < 32 {
		errs = append(errs, "COOKIE_SIGNING_KEY は 32 文字以上で設定する必要がある")
	}

	switch c.RunMode {
	case "", RunModeAll, RunModeAPI, RunModeBatch:
	default:
		errs = append(errs, fmt.Sprintf("RUN_MODE は all, api, batch のいずれかで指定する (%q は使えない)", c.RunMode))
	}
	if c.RunMode == RunModeBatch && !c.AlertReconcile {
		errs = append(errs, "RUN_MODE=batch のときは ALERT_RECONCILE=off を指定できない")
	}

	if len(c.SlackApps) > 0 {
		if err := validateHTTPURL(c.SPIFFEJWKSURL); err != nil {
			errs = append(errs, fmt.Sprintf("SPIFFE_JWKS_URL が不正である: %v", err))
		}
		if strings.TrimSpace(c.SPIFFEJWTAudience) == "" {
			errs = append(errs, "SPIFFE_JWT_AUDIENCE の設定が必須である")
		}
	} else if c.SPIFFEJWKSURL != "" {
		if err := validateHTTPURL(c.SPIFFEJWKSURL); err != nil {
			errs = append(errs, fmt.Sprintf("SPIFFE_JWKS_URL が不正である: %v", err))
		}
	}

	humanUserIDs, userErrs := validateUsers(c.Users)
	errs = append(errs, userErrs...)
	errs = append(errs, validateSlackApps(c.SlackApps, humanUserIDs)...)

	if len(errs) > 0 {
		return errors.New(strings.Join(errs, "; "))
	}
	return nil
}

func validateHTTPURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return err
	}
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return errors.New("http:// または https:// で始まる有効な URL である必要がある")
	}
	return nil
}

func validateUsers(users []UserConfig) (map[string]bool, []string) {
	var errs []string
	seenIDs := make(map[string]bool, len(users))
	if len(users) == 0 {
		return seenIDs, []string{"USERS_JSON には 1 人以上のユーザー定義が必須である"}
	}

	for i, u := range users {
		id := strings.TrimSpace(u.ID)
		if !strings.HasPrefix(id, "U") || len(id) < 2 {
			errs = append(errs, fmt.Sprintf("USERS_JSON[%d].id (%q) は 'U' で始まるユーザー ID である必要がある", i, u.ID))
		} else if id == reservedSystemBotUserID {
			errs = append(errs, fmt.Sprintf("USERS_JSON[%d].id (%q) はシステム予約 ID のため使用できない", i, id))
		} else if seenIDs[id] {
			errs = append(errs, fmt.Sprintf("USERS_JSON[%d].id (%q) が重複している", i, id))
		}
		seenIDs[id] = true

		if strings.TrimSpace(u.DisplayName) == "" {
			errs = append(errs, fmt.Sprintf("USERS_JSON[%d].display_name が空である", i))
		}
		if _, err := bcrypt.Cost([]byte(u.PassphraseHash)); err != nil {
			errs = append(errs, fmt.Sprintf("USERS_JSON[%d].passphrase_hash は有効な bcrypt ハッシュである必要がある: %v", i, err))
		}
	}
	return seenIDs, errs
}
