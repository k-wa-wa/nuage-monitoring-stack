package httpadapter

import (
	"errors"
	"net/http"
	"strings"

	"github.com/labstack/echo/v4"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

// AlertHandler はアラート画面向け API (`/api/alerts`) を処理する。
type AlertHandler struct {
	alertUC *usecase.AlertUsecase
}

// NewAlertHandler は新しい AlertHandler を生成する。
func NewAlertHandler(alertUC *usecase.AlertUsecase) *AlertHandler {
	return &AlertHandler{alertUC: alertUC}
}

// ListAlerts はアラートスレッドの親メッセージを新しい順に返す。
// filter: all (既定) / firing / resolved、before: この ts より古いものだけ、limit: 件数。
func (h *AlertHandler) ListAlerts(c echo.Context) error {
	filter, ok := domain.ParseAlertFilter(c.QueryParam("filter"))
	if !ok {
		return echo.NewHTTPError(http.StatusBadRequest, "invalid filter")
	}
	limit := parseLimitParam(c, 50, 200)
	res, err := h.alertUC.List(filter, strings.TrimSpace(c.QueryParam("before")), limit)
	if err != nil {
		if errors.Is(err, usecase.ErrCountFiringAlerts) {
			return echo.NewHTTPError(http.StatusInternalServerError, "failed to count firing alerts")
		}
		return echo.NewHTTPError(http.StatusInternalServerError, "failed to list alerts")
	}
	return c.JSON(http.StatusOK, map[string]interface{}{
		"items":        toAlertItemDTOs(res.Items),
		"has_more":     res.HasMore,
		"firing_count": res.FiringCount,
	})
}
