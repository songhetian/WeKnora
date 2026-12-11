<!--
  UsagePanel: 平台级 token 消耗概览。

  数据全部来自后端聚合（messages.usage 的真实值），前端不再做二次换算：
  四个固定窗口（今日 / 近 7 天 / 近 30 天 / 累计）是并列口径，不是差值。
  空间明细固定按近 30 天，和第三张卡片对齐，避免表里和卡片的数字对不上。
-->
<template>
  <div class="usage-panel">
    <div class="usage-panel__toolbar">
      <p class="usage-panel__note">{{ t('system.globalSettings.usage.note') }}</p>
      <t-button variant="text" shape="square" size="small" :loading="loading" :disabled="loading"
        :title="t('system.globalSettings.usage.refresh')"
        :aria-label="t('system.globalSettings.usage.refresh')" @click="load">
        <template #icon><t-icon name="refresh" size="16px" /></template>
      </t-button>
    </div>

    <t-alert v-if="error" theme="error" :message="error" />

    <div v-if="loading && !report" class="usage-panel__loading">
      <t-loading :text="t('system.globalSettings.usage.loading')" />
    </div>

    <template v-else>
      <div class="usage-panel__cards">
        <article v-for="card in cards" :key="card.key" class="usage-card">
          <span class="usage-card__label">{{ card.label }}</span>
          <span class="usage-card__figure">
            <span class="usage-card__value">{{ formatNumber(card.bucket.tokens) }}</span>
            <span class="usage-card__unit">tokens</span>
          </span>
          <span class="usage-card__meta">
            {{ t('system.globalSettings.usage.ioSplit', {
              prompt: formatNumber(card.bucket.prompt_tokens),
              completion: formatNumber(card.bucket.completion_tokens),
            }) }}
          </span>
          <span class="usage-card__meta">
            {{ t('system.globalSettings.usage.messageCount', { count: card.bucket.messages }) }}
          </span>
        </article>
      </div>

      <section class="usage-panel__spaces">
        <header class="usage-panel__spaces-head">
          <h3 class="usage-panel__spaces-title">{{ t('system.globalSettings.usage.bySpace') }}</h3>
          <span class="usage-panel__spaces-range">{{ windowLabel }}</span>
        </header>
        <t-table row-key="tenant_id" :data="spaces" :columns="columns" :loading="loading" size="medium"
          hover :aria-label="t('system.globalSettings.usage.bySpace')" class="usage-panel__table">
          <template #space="{ row }">
            <span class="usage-panel__space">{{ row.tenant_name || `#${row.tenant_id}` }}</span>
          </template>
          <template #messages="{ row }">{{ formatNumber(row.messages) }}</template>
          <template #prompt="{ row }">{{ formatNumber(row.prompt_tokens) }}</template>
          <template #completion="{ row }">{{ formatNumber(row.completion_tokens) }}</template>
          <template #tokens="{ row }">
            <span class="usage-panel__total">{{ formatNumber(row.tokens) }}</span>
          </template>
          <template #share="{ row }">
            <div class="usage-panel__share">
              <span class="usage-panel__share-bar">
                <span class="usage-panel__share-fill" :style="{ width: `${shareOf(row)}%` }" />
              </span>
              <span class="usage-panel__share-value">{{ shareOf(row).toFixed(1) }}%</span>
            </div>
          </template>
        </t-table>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getUsageReport, type UsageBucket, type UsageReport } from '@/api/system'

const { t, locale } = useI18n()

const loading = ref(false)
const error = ref('')
const report = ref<UsageReport | null>(null)

const EMPTY: UsageBucket = {
  tokens: 0,
  prompt_tokens: 0,
  completion_tokens: 0,
  cached_tokens: 0,
  messages: 0,
}

const cards = computed(() => [
  { key: 'today', label: t('system.globalSettings.usage.today'), bucket: report.value?.summary.today ?? EMPTY },
  { key: 'week', label: t('system.globalSettings.usage.last7'), bucket: report.value?.summary.last_7_days ?? EMPTY },
  { key: 'month', label: t('system.globalSettings.usage.last30'), bucket: report.value?.summary.last_30_days ?? EMPTY },
  { key: 'total', label: t('system.globalSettings.usage.total'), bucket: report.value?.summary.total ?? EMPTY },
])

const spaces = computed(() => report.value?.spaces ?? [])

/** 占比以「近 30 天」为分母：与明细表的窗口一致，不会看着两套基准。 */
const monthTokens = computed(() => report.value?.summary.last_30_days.tokens ?? 0)

const windowLabel = computed(() => {
  const start = report.value?.window_start
  if (!start) return t('system.globalSettings.usage.last30')
  const date = new Date(start)
  if (Number.isNaN(date.getTime())) return t('system.globalSettings.usage.last30')
  return t('system.globalSettings.usage.rangeSince', { date: date.toLocaleDateString(locale.value) })
})

const columns = computed(() => [
  { colKey: 'space', title: t('system.globalSettings.usage.colSpace'), minWidth: 180 },
  { colKey: 'messages', title: t('system.globalSettings.usage.colMessages'), width: 110, align: 'right' as const },
  { colKey: 'prompt', title: t('system.globalSettings.usage.colPrompt'), width: 130, align: 'right' as const },
  { colKey: 'completion', title: t('system.globalSettings.usage.colCompletion'), width: 120, align: 'right' as const },
  { colKey: 'tokens', title: t('system.globalSettings.usage.colTokens'), width: 130, align: 'right' as const },
  { colKey: 'share', title: t('system.globalSettings.usage.colShare'), width: 170 },
])

function formatNumber(value: number): string {
  return new Intl.NumberFormat(locale.value).format(value ?? 0)
}

function shareOf(row: { tokens: number }): number {
  if (!monthTokens.value) return 0
  return (row.tokens / monthTokens.value) * 100
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    report.value = await getUsageReport()
  } catch (err: any) {
    error.value = err?.message || t('system.globalSettings.usage.loadFailed')
  } finally {
    loading.value = false
  }
}

onMounted(() => { void load() })
</script>

<style scoped lang="less">
@import (reference) '@/components/css/settings-table.less';

.usage-panel {
  display: flex;
  flex-direction: column;
  gap: var(--app-space-4);

  &__toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  &__note {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--app-text-sm);
    line-height: 1.6;
    color: var(--td-text-color-placeholder);
  }

  &__loading {
    display: flex;
    justify-content: center;
    padding: 48px 0;
  }

  // 四张等宽卡片：数字是主角，标签和拆分只做注释，字号拉开层级。
  &__cards {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--app-space-3);
  }

  &__spaces-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 8px;
  }

  &__spaces-title {
    margin: 0;
    font-size: var(--app-text-md);
    font-weight: 600;
    color: var(--td-text-color-primary);
  }

  &__spaces-range {
    font-size: var(--app-text-xs);
    color: var(--td-text-color-placeholder);
  }

  &__table {
    .settings-data-table();

    :deep(thead th) {
      background: var(--td-bg-color-secondarycontainer);
      color: var(--td-text-color-secondary);
      font-weight: 500;
    }

    :deep(.t-table tbody tr:last-child td) { border-bottom: 0; }
    :deep(td) { font-variant-numeric: tabular-nums; }
  }

  &__space {
    font-size: var(--app-text-base);
    color: var(--td-text-color-primary);
  }

  &__total {
    font-weight: 500;
    color: var(--td-text-color-primary);
  }

  &__share {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  &__share-bar {
    flex: 1 1 auto;
    height: 4px;
    border-radius: var(--app-radius-pill);
    background: var(--td-bg-color-secondarycontainer);
    overflow: hidden;
  }

  &__share-fill {
    display: block;
    height: 100%;
    border-radius: var(--app-radius-pill);
    background: var(--td-brand-color);
  }

  &__share-value {
    flex: 0 0 auto;
    min-width: 44px;
    text-align: right;
    font-size: var(--app-text-sm);
    color: var(--td-text-color-secondary);
    font-variant-numeric: tabular-nums;
  }
}

.usage-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: var(--app-space-3) var(--app-space-4);
  border: 1px solid var(--td-component-stroke);
  border-radius: var(--app-radius-md);
  background: var(--td-bg-color-container);

  &__label {
    font-size: var(--app-text-sm);
    color: var(--td-text-color-secondary);
  }

  &__figure {
    display: flex;
    align-items: baseline;
    gap: 4px;
    min-width: 0;
  }

  &__value {
    font-size: var(--app-text-3xl);
    font-weight: 600;
    line-height: 1.2;
    color: var(--td-text-color-primary);
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__unit {
    font-size: var(--app-text-xs);
    color: var(--td-text-color-placeholder);
  }

  &__meta {
    font-size: var(--app-text-xs);
    line-height: 1.5;
    color: var(--td-text-color-placeholder);
    font-variant-numeric: tabular-nums;
  }
}

@media (max-width: 720px) {
  .usage-panel__cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
