package types

import "time"

// UsageBucket 是某一时间窗口内的 token 消耗汇总。
// 字段取自模型返回的 usage（见 messages.usage），不是估算值。
type UsageBucket struct {
	// Tokens 是输入 + 输出的总和，等于各条消息 total_tokens 之和。
	Tokens int64 `json:"tokens" gorm:"column:tokens"`
	// PromptTokens / CompletionTokens 用于回答「是谁在烧 token」之后的
	// 「烧在输入还是输出」——长上下文问答的输入占比通常远高于直觉。
	PromptTokens     int64 `json:"prompt_tokens" gorm:"column:prompt_tokens"`
	CompletionTokens int64 `json:"completion_tokens" gorm:"column:completion_tokens"`
	// CachedTokens 是命中前缀缓存的部分，从成本角度看这部分最便宜。
	CachedTokens int64 `json:"cached_tokens" gorm:"column:cached_tokens"`
	// Messages 是参与统计的消息条数，用来区分「贵」和「频繁」。
	Messages int64 `json:"messages" gorm:"column:messages"`
}

// TenantUsage 是按空间聚合的一行。
type TenantUsage struct {
	TenantID   uint64 `json:"tenant_id"`
	TenantName string `json:"tenant_name"`
	UsageBucket
}

// UsageSummary 是四个固定时间窗口的汇总。固定窗口而不是任意区间，
// 是因为管理员真正会问的只有「今天怎么样」「这个月怎么样」。
type UsageSummary struct {
	Today      UsageBucket `json:"today"`
	Last7Days  UsageBucket `json:"last_7_days"`
	Last30Days UsageBucket `json:"last_30_days"`
	Total      UsageBucket `json:"total"`
}

// UsageReport 是 /system/admin/usage 的响应体。
type UsageReport struct {
	Summary UsageSummary `json:"summary"`
	// Spaces 按近 30 天消耗降序排列；没有消耗的空间不出现。
	Spaces []*TenantUsage `json:"spaces"`
	// WindowStart 是 Spaces 的统计起点，前端据此说明「近 30 天」。
	WindowStart time.Time `json:"window_start"`
	GeneratedAt time.Time `json:"generated_at"`
}
