package batch_test

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/adapter/batch"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgres"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/postgrestest"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/realtime"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

type stubAlertLister struct {
	calls  atomic.Int32
	alerts []domain.ActiveAlert
	err    error
}

func (s *stubAlertLister) ListAlerts(context.Context) ([]domain.ActiveAlert, error) {
	s.calls.Add(1)
	return s.alerts, s.err
}

type noopPush struct{}

func (noopPush) Broadcast(context.Context, domain.PushNotification)                     {}
func (noopPush) BroadcastToUser(context.Context, string, domain.PushNotification)       {}
func (noopPush) BroadcastToChannel(context.Context, domain.Channel, domain.PushNotification) {}

func newTestAlertUC(t *testing.T) (*usecase.AlertUsecase, *postgres.DB) {
	t.Helper()
	dsn := postgrestest.CreateTestDSN(t)
	if err := postgres.MigrateUp(dsn); err != nil {
		t.Fatalf("MigrateUp failed: %v", err)
	}
	db, err := postgres.InitDB(dsn)
	if err != nil {
		t.Fatalf("InitDB failed: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return usecase.NewAlertUsecase(db, db, nil, noopPush{}, realtime.NewLocalLocker()), db
}

func TestAlertReconciler_RunOnce(t *testing.T) {
	t.Run("正常時は Alertmanager と突き合わせてスレッドを作成する", func(t *testing.T) {
		alertUC, db := newTestAlertUC(t)
		lister := &stubAlertLister{
			alerts: []domain.ActiveAlert{
				{
					Fingerprint: "fp-batch-1",
					Alertname:   "BatchTestAlert",
					Labels:      map[string]string{"alertname": "BatchTestAlert", "severity": "warning"},
					Annotations: map[string]string{"summary": "test summary"},
				},
			},
		}
		r := batch.NewAlertReconciler(alertUC, lister, time.Minute)
		if err := r.RunOnce(context.Background()); err != nil {
			t.Fatalf("RunOnce failed: %v", err)
		}
		msgs, _, err := db.ListChannelMessagesAsc(domain.ChannelAlertmanager, "", 10)
		if err != nil || len(msgs) != 1 || msgs[0].AlertStatus != "firing" {
			t.Fatalf("expected 1 firing alert message, got %+v (err=%v)", msgs, err)
		}
	})

	t.Run("Alertmanager 取得失敗時はエラーを返す", func(t *testing.T) {
		alertUC, _ := newTestAlertUC(t)
		lister := &stubAlertLister{err: errors.New("unreachable")}
		r := batch.NewAlertReconciler(alertUC, lister, time.Minute)
		if err := r.RunOnce(context.Background()); err == nil {
			t.Fatal("expected error from RunOnce")
		}
	})
}

func TestAlertReconciler_Run(t *testing.T) {
	alertUC, _ := newTestAlertUC(t)
	lister := &stubAlertLister{}
	r := batch.NewAlertReconciler(alertUC, lister, 10*time.Millisecond)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		r.Run(ctx)
	}()

	deadline := time.Now().Add(time.Second)
	for lister.calls.Load() < 2 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	<-done

	if lister.calls.Load() < 2 {
		t.Fatalf("expected Run to execute at least twice, got %d", lister.calls.Load())
	}
}
