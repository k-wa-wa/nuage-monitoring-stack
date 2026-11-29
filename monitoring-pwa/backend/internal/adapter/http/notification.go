package httpadapter

import (
	"net/http"
	"strings"

	"github.com/labstack/echo/v4"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

// NotificationHandler は通知画面向け API (`/api/notifications`) を処理する。
type NotificationHandler struct {
	notifyUC *usecase.NotificationUsecase
}

// NewNotificationHandler は新しい NotificationHandler を生成する。
func NewNotificationHandler(notifyUC *usecase.NotificationUsecase) *NotificationHandler {
	return &NotificationHandler{notifyUC: notifyUC}
}

// ListNotifications は通知スレッドの親メッセージを新しい順に返す。
// before: この ts より古いものだけ、limit: 件数。
func (h *NotificationHandler) ListNotifications(c echo.Context) error {
	limit := parseLimitParam(c, 50, 200)
	res, err := h.notifyUC.List(strings.TrimSpace(c.QueryParam("before")), limit)
	if err != nil {
		return echo.NewHTTPError(http.StatusInternalServerError, "failed to list notifications")
	}
	return c.JSON(http.StatusOK, map[string]interface{}{
		"items":    toNotificationItemDTOs(res.Items),
		"has_more": res.HasMore,
	})
}
