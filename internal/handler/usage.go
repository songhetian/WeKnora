package handler

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/Tencent/WeKnora/internal/application/service"
	"github.com/Tencent/WeKnora/internal/logger"
)

// UsageHandler 暴露平台级 token 用量报表。
//
// 独立成一个 handler 而不是塞进 SystemHandler：SystemHandler 的构造参数已经
// 很长，任何新能力挂上去都要连带改动依赖链；用量统计是纯只读聚合，
// 单独挂一条路由可以随时摘掉而不牵动其他接口。
type UsageHandler struct {
	usageSvc *service.UsageService
}

// NewUsageHandler creates the token usage handler.
func NewUsageHandler(usageSvc *service.UsageService) *UsageHandler {
	return &UsageHandler{usageSvc: usageSvc}
}

// GetUsage godoc
// @Summary      Token usage report
// @Description  Aggregates the token usage recorded on assistant messages (prompt / completion / total / cached) into fixed windows — today, last 7 days, last 30 days, all time — plus a per-workspace breakdown over the last 30 days. System administrators only.
// @Tags         System Admin
// @Produce      json
// @Success      200  {object}  types.UsageReport  "Usage report"
// @Failure      403  {object}  map[string]interface{}  "Forbidden: not a system admin"
// @Failure      500  {object}  map[string]interface{}  "Aggregation failed"
// @x-agent {"id":"system_admin.usage","risk":"read","system_admin":true,"root":"usage"}
// @x-agent-hint "Returns token consumption from messages.usage. summary holds today / last_7_days / last_30_days / total buckets; spaces is a per-workspace breakdown over the last 30 days, sorted by tokens descending."
// @Router       /system/admin/usage [get]
func (h *UsageHandler) GetUsage(c *gin.Context) {
	ctx := logger.CloneContext(c.Request.Context())

	report, err := h.usageSvc.Report(ctx, time.Now())
	if err != nil {
		logger.Errorf(ctx, "Error aggregating token usage: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to aggregate token usage"})
		return
	}

	c.JSON(http.StatusOK, report)
}
