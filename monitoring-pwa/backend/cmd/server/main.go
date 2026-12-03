package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/golang-migrate/migrate/v4"
	"github.com/labstack/echo/v4"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/adapter/batch"
	httpadapter "github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/adapter/http"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/adapter/slackapi"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/config"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/alertmanager"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/dbmigrate"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgres"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/realtime"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/spiffe"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/webpush"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

// alertReconcileInterval は Alertmanager と発生中のスレッドを突き合わせる間隔である。
const alertReconcileInterval = time.Minute

// migrateWaitTimeout は initContainer の `migrate up` で Postgres の起動を待つ上限時間である。
var migrateWaitTimeout = 60 * time.Second

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		switch os.Args[1] {
		case "migrate":
			os.Exit(runMigrate(os.Args[2:]))
		default:
			slog.Error("unknown command", "command", os.Args[1], "usage", "server [migrate <up|down --all|version>] [-mode all|api|batch] [-once]")
			os.Exit(1)
		}
	}

	modeFlag := flag.String("mode", "", "起動モード (all | api | batch)")
	onceFlag := flag.Bool("once", false, "batch モード時に 1 回だけ実行して終了する")
	flag.Parse()

	cfg, err := config.Load()
	if err != nil {
		slog.Error("invalid configuration", "error", err)
		os.Exit(1)
	}
	if strings.TrimSpace(*modeFlag) != "" {
		cfg.RunMode = strings.TrimSpace(*modeFlag)
		if err := cfg.Validate(); err != nil {
			slog.Error("invalid configuration", "error", err)
			os.Exit(1)
		}
	}
	if cfg.RunMode == "" {
		cfg.RunMode = config.RunModeAll
	}
	if *onceFlag && cfg.RunMode != config.RunModeBatch {
		slog.Error("-once flag requires batch mode")
		os.Exit(1)
	}

	users := toDomainUsers(cfg.Users)
	bots := toDomainBots(cfg.SlackApps)

	if cfg.DBAutoMigrate {
		slog.Info("DB_AUTO_MIGRATE is enabled; running migrations before startup", "db", redactDSN(cfg.PostgresDSN))
		if err := dbmigrate.Up(cfg.PostgresDSN); err != nil {
			slog.Error("failed to run auto-migration", "error", err)
			os.Exit(1)
		}
	}

	// Postgres データベースの初期化（既定ではスキーマ版の検証のみ行う）
	db, err := postgres.InitDB(cfg.PostgresDSN)
	if err != nil {
		slog.Error("failed to initialize Postgres database", "error", err)
		os.Exit(1)
	}
	defer db.Close()

	if err := db.EnsureUserChannels(users, bots); err != nil {
		slog.Error("failed to initialize user DM channels", "error", err)
		os.Exit(1)
	}

	hub := realtime.NewHub()
	amClient := alertmanager.NewClient(cfg.AlertmanagerURL)
	sender := webpush.NewSender(cfg.VAPIDPublicKey, cfg.VAPIDPrivateKey, cfg.VAPIDSubject, db, db)
	verifier := spiffe.NewVerifier(cfg.SPIFFEJWKSURL, cfg.SPIFFEJWTAudience)
	e, alertUC := buildApp(cfg, users, bots, verifier, db, hub, sender)
	reconciler := batch.NewAlertReconciler(alertUC, amClient, alertReconcileInterval)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// 注意: 現状はプロセス内メモリを使う realtime.Hub と realtime.LocalLocker を利用している。
	// そのため RUN_MODE=api と RUN_MODE=batch を別プロセス・別 Pod に分離して稼働させる場合は、
	// batch 側の更新イベントを API プロセスの SSE / Socket Mode に届けられず、アラート処理の排他も共有されない。
	// また RUN_MODE=batch は HTTP サーバー (/health を含む) を起動しないため、常駐 Deployment にする場合は
	// HTTP probe を使わずプロセス生存確認などへ切り替えるか、-once による CronJob として実行する必要がある。
	if cfg.RunMode == config.RunModeBatch {
		if *onceFlag {
			slog.Info("running alert reconciler once", "db", redactDSN(cfg.PostgresDSN))
			if err := reconciler.RunOnce(ctx); err != nil {
				slog.Error("alert reconcile failed", "error", err)
				os.Exit(1)
			}
			return
		}
		slog.Info("starting alert reconciler worker", "db", redactDSN(cfg.PostgresDSN))
		reconciler.Run(ctx)
		slog.Info("alert reconciler worker stopped")
		return
	}

	// 解決・発生の Webhook の取りこぼしを、Alertmanager との突き合わせで埋める
	if cfg.RunMode == config.RunModeAll && cfg.AlertReconcile {
		go reconciler.Run(ctx)
	} else if cfg.RunMode == config.RunModeAPI {
		slog.Info("running in API-only mode; alert reconciler is disabled")
	} else {
		slog.Warn("alert reconcile is disabled by ALERT_RECONCILE=off; missed alertmanager webhooks will not be recovered")
	}

	go func() {
		slog.Info("starting server", "port", cfg.Port, "db", redactDSN(cfg.PostgresDSN), "mode", cfg.RunMode)
		if err := e.Start(":" + cfg.Port); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server stopped", "error", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	slog.Info("shutting down server")
	hub.DisconnectAll("server_shutdown")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := e.Shutdown(shutdownCtx); err != nil {
		slog.Error("graceful shutdown failed", "error", err)
	}
}

func redactDSN(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return "<invalid>"
	}
	return u.Redacted()
}

func runMigrate(args []string) int {
	if len(args) == 0 {
		slog.Error("invalid migrate arguments", "usage", "server migrate <up|down --all|version>")
		return 1
	}

	dsn, err := config.LoadPostgresDSN()
	if err != nil {
		slog.Error("invalid POSTGRES_DSN", "error", err)
		return 1
	}

	switch args[0] {
	case "up":
		if len(args) != 1 {
			slog.Error("invalid migrate up arguments", "usage", "server migrate up")
			return 1
		}
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		if err := dbmigrate.UpWithWait(ctx, dsn, migrateWaitTimeout); err != nil {
			slog.Error("migration up failed", "error", err)
			return 1
		}
		ver, dirty, err := dbmigrate.Version(dsn)
		if err != nil {
			slog.Error("failed to verify migration version after up", "error", err)
			return 1
		}
		if dirty {
			slog.Error("database is dirty after migration", "version", ver)
			return 1
		}
		slog.Info("migration up completed", "version", ver)
		return 0
	case "down":
		if len(args) != 2 || args[1] != "--all" {
			slog.Error("migrate down drops all tables including subscriptions; pass --all to confirm", "usage", "server migrate down --all")
			return 1
		}
		if err := dbmigrate.Down(dsn); err != nil {
			slog.Error("migration down failed", "error", err)
			return 1
		}
		slog.Info("migration down completed")
		return 0
	case "version":
		if len(args) != 1 {
			slog.Error("invalid migrate version arguments", "usage", "server migrate version")
			return 1
		}
		ver, dirty, err := dbmigrate.Version(dsn)
		if errors.Is(err, migrate.ErrNilVersion) {
			fmt.Println("version: none")
			return 0
		}
		if err != nil {
			slog.Error("failed to read migration version", "error", err)
			return 1
		}
		fmt.Printf("version: %d dirty: %v\n", ver, dirty)
		if dirty {
			return 1
		}
		return 0
	default:
		slog.Error("unknown migrate subcommand", "subcommand", args[0], "usage", "server migrate <up|down --all|version>")
		return 1
	}
}

func buildApp(
	cfg config.Config,
	users []domain.User,
	bots []domain.BotIdentity,
	verifier usecase.BotTokenVerifier,
	db *postgres.DB,
	hub *realtime.Hub,
	sender usecase.PushSender,
) (*echo.Echo, *usecase.AlertUsecase) {
	authUC := usecase.NewAuthUsecase([]byte(cfg.CookieSigningKey), users)
	chatUC := usecase.NewChatUsecase(db, db, db, hub, hub, sender, bots...)
	alertUC := usecase.NewAlertUsecase(db, db, hub, sender, realtime.NewLocalLocker())
	notifyUC := usecase.NewNotificationUsecase(db, db, hub, sender)
	subUC := usecase.NewSubscriptionUsecase(cfg.VAPIDPublicKey, db, sender)
	socketUC := usecase.NewSocketUsecase(hub, verifier, bots)
	slackH := slackapi.NewHandler(cfg.Port, chatUC, authUC, socketUC)

	e := httpadapter.NewRouter(httpadapter.Dependencies{
		Auth:         authUC,
		Chat:         chatUC,
		Alert:        alertUC,
		Notification: notifyUC,
		Subscription: subUC,
		Slack:        slackH,
	})
	return e, alertUC
}

func toDomainUsers(cfgUsers []config.UserConfig) []domain.User {
	users := make([]domain.User, 0, len(cfgUsers))
	for _, u := range cfgUsers {
		users = append(users, domain.User{
			ID:             u.ID,
			Name:           u.Name,
			DisplayName:    u.DisplayName,
			PassphraseHash: u.PassphraseHash,
		})
	}
	return users
}

func toDomainBots(cfgApps []config.SlackAppConfig) []domain.BotIdentity {
	bots := make([]domain.BotIdentity, 0, len(cfgApps))
	for _, a := range cfgApps {
		bots = append(bots, domain.BotIdentity{
			AppID:       a.ID,
			Sub:         a.Auth.SPIFFEID,
			UserID:      a.BotUser.UserID,
			BotID:       a.BotUser.BotID,
			Name:        a.Name,
			DisplayName: a.BotUser.DisplayName,
		})
	}
	return bots
}
