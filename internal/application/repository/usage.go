package repository

import (
	"context"
	"fmt"
	"time"

	"github.com/Tencent/WeKnora/internal/types"
	"gorm.io/gorm"
)

// UsageRepository 汇总 messages.usage 里已经落库的 token 消耗。
//
// 为什么要 join sessions：messages 本身不带租户维度，租户在会话上。
// 只有走这一层 join，「按空间统计」才和权限模型一致——一个空间看到多少，
// 报表就统计多少，不会把 A 空间的对话算到 B 空间头上。
type UsageRepository struct {
	db *gorm.DB
}

// NewUsageRepository creates the token usage repository.
func NewUsageRepository(db *gorm.DB) *UsageRepository {
	return &UsageRepository{db: db}
}

// tokenExpr 返回从 usage json 里取某个计数字段的 SQL 表达式。
// PostgreSQL 用 ->> + 强制转型；SQLite 用 json_extract + CAST。
// 字段名只来自本文件的常量，不接受外部输入。
func (r *UsageRepository) tokenExpr(field string) string {
	if r.db.Dialector.Name() == "sqlite" {
		return fmt.Sprintf("CAST(json_extract(m.usage, '$.%s') AS INTEGER)", field)
	}
	return fmt.Sprintf("(m.usage->>'%s')::bigint", field)
}

func (r *UsageRepository) aggregateSelect() string {
	return fmt.Sprintf(
		`COALESCE(SUM(%s), 0) AS tokens,
		 COALESCE(SUM(%s), 0) AS prompt_tokens,
		 COALESCE(SUM(%s), 0) AS completion_tokens,
		 COALESCE(SUM(%s), 0) AS cached_tokens,
		 COUNT(*) AS messages`,
		r.tokenExpr("total_tokens"),
		r.tokenExpr("prompt_tokens"),
		r.tokenExpr("completion_tokens"),
		r.tokenExpr("cached_tokens"),
	)
}

// 只统计真正产生了 usage 的消息：中断、纯回执、历史遗留行都没有 usage，
// 把它们按 0 计入会把「消息数」撑大，让平均值失真。
const usageBaseFrom = `FROM messages m
	JOIN sessions s ON s.id = m.session_id
	WHERE m.deleted_at IS NULL
	  AND m.usage IS NOT NULL`

// Bucket 汇总 since 之后（含）的消耗；since 为零值表示不限时间。
func (r *UsageRepository) Bucket(ctx context.Context, since time.Time) (*types.UsageBucket, error) {
	query := fmt.Sprintf(`SELECT %s %s`, r.aggregateSelect(), usageBaseFrom)
	args := []interface{}{}
	if !since.IsZero() {
		query += ` AND m.created_at >= ?`
		args = append(args, since)
	}

	var bucket types.UsageBucket
	if err := r.db.WithContext(ctx).Raw(query, args...).Scan(&bucket).Error; err != nil {
		return nil, err
	}
	return &bucket, nil
}

// ByTenant 按空间聚合 since 之后的消耗，消耗高的排前面。
func (r *UsageRepository) ByTenant(ctx context.Context, since time.Time) ([]*types.TenantUsage, error) {
	// JOIN tenants 必须出现在 WHERE 之前，所以这里不复用 usageBaseFrom。
	query := fmt.Sprintf(`SELECT s.tenant_id AS tenant_id,
		 COALESCE(t.name, '') AS tenant_name,
		 %s
		 FROM messages m
		 JOIN sessions s ON s.id = m.session_id
		 LEFT JOIN tenants t ON t.id = s.tenant_id
		 WHERE m.deleted_at IS NULL
		   AND m.usage IS NOT NULL`, r.aggregateSelect())
	args := []interface{}{}
	if !since.IsZero() {
		query += ` AND m.created_at >= ?`
		args = append(args, since)
	}
	query += ` GROUP BY s.tenant_id, t.name ORDER BY tokens DESC, s.tenant_id ASC`

	var rows []*types.TenantUsage
	if err := r.db.WithContext(ctx).Raw(query, args...).Scan(&rows).Error; err != nil {
		return nil, err
	}
	return rows, nil
}
