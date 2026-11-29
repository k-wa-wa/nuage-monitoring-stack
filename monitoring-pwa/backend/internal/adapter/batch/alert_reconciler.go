package batch

import (
	"context"
	"log/slog"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

const defaultReconcileTimeout = 30 * time.Second

// AlertReconciler は Alertmanager API と発生中のアラートスレッドを定期的に突き合わせるバッチ起動口である。
type AlertReconciler struct {
	alertUC  *usecase.AlertUsecase
	lister   usecase.AlertLister
	interval time.Duration
	timeout  time.Duration
}

// NewAlertReconciler は新しい AlertReconciler を生成する。
func NewAlertReconciler(alertUC *usecase.AlertUsecase, lister usecase.AlertLister, interval time.Duration) *AlertReconciler {
	return &AlertReconciler{
		alertUC:  alertUC,
		lister:   lister,
		interval: interval,
		timeout:  defaultReconcileTimeout,
	}
}

// RunOnce は Alertmanager との突き合わせを 1 回だけ実行する (CronJob 等のワンショット実行向け)。
func (r *AlertReconciler) RunOnce(ctx context.Context) error {
	rctx, cancel := context.WithTimeout(ctx, r.timeout)
	defer cancel()
	return r.alertUC.Reconcile(rctx, r.lister)
}

// Run は起動直後と interval ごとに突き合わせを実行し、ctx が終了するまで待機する。
func (r *AlertReconciler) Run(ctx context.Context) {
	run := func() {
		if err := r.RunOnce(ctx); err != nil {
			slog.Warn("alert reconcile failed; nothing changed", "error", err)
		}
	}
	run()
	ticker := time.NewTicker(r.interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run()
		}
	}
}
