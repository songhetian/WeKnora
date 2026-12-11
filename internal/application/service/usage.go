package service

import (
	"context"
	"time"

	"github.com/Tencent/WeKnora/internal/application/repository"
	"github.com/Tencent/WeKnora/internal/types"
)

// UsageService 把仓储层的原始聚合整理成一份可直接渲染的报表。
//
// 四个窗口（今日 / 近 7 天 / 近 30 天 / 累计）是并列关系而不是互相包含：
// 管理员看「今天」是为了判断当下的用量是否异常，看「累计」是为了知道
// 这套部署上线以来总共花了多少，两者都不是差值。
type UsageService struct {
	repo *repository.UsageRepository
}

// NewUsageService creates the token usage service.
func NewUsageService(repo *repository.UsageRepository) *UsageService {
	return &UsageService{repo: repo}
}

// dayStart 返回 now 所在自然日的零点（按服务器本地时区）。
// 用 Truncate(24h) 会把日期按 UTC 对齐，在东八区会差出 8 小时，
// 「今日」就会把昨天下午算进来。
func dayStart(now time.Time) time.Time {
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
}

// Report 生成用量报表。spaces 固定按近 30 天窗口聚合，
// 与卡片上的「近 30 天」对齐，避免表里和卡片的数字对不上。
func (s *UsageService) Report(ctx context.Context, now time.Time) (*types.UsageReport, error) {
	today := dayStart(now)
	since7 := today.AddDate(0, 0, -6)
	since30 := today.AddDate(0, 0, -29)

	todayBucket, err := s.repo.Bucket(ctx, today)
	if err != nil {
		return nil, err
	}
	weekBucket, err := s.repo.Bucket(ctx, since7)
	if err != nil {
		return nil, err
	}
	monthBucket, err := s.repo.Bucket(ctx, since30)
	if err != nil {
		return nil, err
	}
	totalBucket, err := s.repo.Bucket(ctx, time.Time{})
	if err != nil {
		return nil, err
	}
	spaces, err := s.repo.ByTenant(ctx, since30)
	if err != nil {
		return nil, err
	}
	if spaces == nil {
		spaces = []*types.TenantUsage{}
	}

	return &types.UsageReport{
		Summary: types.UsageSummary{
			Today:      *todayBucket,
			Last7Days:  *weekBucket,
			Last30Days: *monthBucket,
			Total:      *totalBucket,
		},
		Spaces:      spaces,
		WindowStart: since30,
		GeneratedAt: now,
	}, nil
}
