<!--
  ImportUsersDialog: 系统管理员批量导入员工账号。

  设计取舍：
  - 解析在前端完成（SheetJS），后端只保留「按人创建」这一个入口，避免为
    一次性的导入再开一套批量接口，也避免工号/邮箱规则在两端各写一遍。
  - 同名邮箱是幂等的：后端已存在返回 200 + 既有用户，这里记为「已存在」而不是失败。
  - 密码列留空时由服务端生成一次性随机密码，导入结束后可以下载「账号密码表」，
    否则 HR 拿不到初始密码。
-->
<template>
  <!-- 触发器：沿用 CreateUserDialog 的锚点写法，按钮由父组件通过插槽传入 -->
  <span class="system-admin-action-popup-anchor" @click="openDialog">
    <slot />
  </span>
  <t-dialog :visible="visible && active" :header="false" :footer="false" width="760px" placement="center"
    :close-on-esc-keydown="!importing" :close-on-overlay-click="!importing" :destroy-on-close="true"
    class="system-admin-action-dialog import-users-dialog" @close="close">
    <div class="system-admin-action-popup-inner import-users">
      <div class="system-admin-action-popup-title">{{ t('system.globalSettings.importUsers.title') }}</div>
      <p class="system-admin-action-popup-hint">{{ t('system.globalSettings.importUsers.hint') }}</p>

      <!-- 第一步：选择题 -->
      <template v-if="phase === 'idle'">
        <div class="import-users__dropzone" :class="{ 'is-active': dragActive }" role="button" tabindex="0"
          @click="pickFile" @keydown.enter.prevent="pickFile" @dragover.prevent="dragActive = true"
          @dragleave.prevent="dragActive = false" @drop.prevent="onDrop">
          <t-icon name="upload" size="28px" />
          <p class="import-users__drop-title">{{ t('system.globalSettings.importUsers.dropTitle') }}</p>
          <p class="import-users__drop-hint">{{ t('system.globalSettings.importUsers.dropHint') }}</p>
          <t-button theme="primary" variant="outline" size="small" @click.stop="pickFile">
            {{ t('system.globalSettings.importUsers.chooseFile') }}
          </t-button>
        </div>
        <input ref="fileInput" type="file" accept=".xlsx,.xls,.csv" class="import-users__file-input"
          @change="onFileChange" />
        <div class="import-users__template-row">
          <t-button variant="text" size="small" @click="downloadTemplate">
            <template #icon><t-icon name="download" /></template>
            {{ t('system.globalSettings.importUsers.downloadTemplate') }}
          </t-button>
          <span class="import-users__template-hint">{{ t('system.globalSettings.importUsers.templateHint') }}</span>
        </div>
        <t-alert v-if="parseError" theme="error" :message="parseError" />
      </template>

      <!-- 第二步：预览与校验 -->
      <template v-else-if="phase === 'preview'">
        <div class="import-users__summary">
          <span>{{ t('system.globalSettings.importUsers.summary', { total: rows.length, ready: importableCount, invalid: rows.length - importableCount }) }}</span>
          <div class="import-users__summary-actions">
            <t-button variant="text" size="small" @click="reset">{{ t('system.globalSettings.importUsers.reselect') }}</t-button>
          </div>
        </div>
        <div class="import-users__table">
          <t-table row-key="key" :data="previewRows" :columns="columns" size="small" max-height="320" hover
            :row-class-name="rowClassName">
            <template #index="{ rowIndex }">
              <span class="import-users__muted">{{ rowIndex + 1 }}</span>
            </template>
            <template #password="{ row }">
              <span class="import-users__muted">{{ row.password ? '••••••' : t('system.globalSettings.importUsers.autoPassword') }}</span>
            </template>
            <template #state="{ row }">
              <span v-if="row.errors.length" class="import-users__invalid">{{ row.errors[0] }}</span>
              <span v-else class="import-users__valid">{{ t('system.globalSettings.importUsers.ready') }}</span>
            </template>
          </t-table>
        </div>
      </template>

      <!-- 第三步：导入中 -->
      <template v-else-if="phase === 'importing'">
        <div class="import-users__progress">
          <t-progress :percentage="percentage" theme="line" :label="false" />
          <p class="import-users__progress-text">
            {{ t('system.globalSettings.importUsers.progress', { done: progress.done, total: progress.total }) }}
          </p>
        </div>
      </template>

      <!-- 第四步：结果 -->
      <template v-else>
        <div class="import-users__result">
          <div class="import-users__result-item">
            <span class="import-users__result-num is-created">{{ result.created }}</span>
            <span class="import-users__result-label">{{ t('system.globalSettings.importUsers.created') }}</span>
          </div>
          <div class="import-users__result-item">
            <span class="import-users__result-num is-exists">{{ result.exists }}</span>
            <span class="import-users__result-label">{{ t('system.globalSettings.importUsers.exists') }}</span>
          </div>
          <div class="import-users__result-item">
            <span class="import-users__result-num is-failed">{{ result.failed }}</span>
            <span class="import-users__result-label">{{ t('system.globalSettings.importUsers.failed') }}</span>
          </div>
        </div>
        <div v-if="failures.length" class="import-users__failures">
          <p class="import-users__failures-title">{{ t('system.globalSettings.importUsers.failureTitle') }}</p>
          <ul>
            <li v-for="item in failures.slice(0, 20)" :key="item.email">
              <strong>{{ item.username || item.email }}</strong>
              <span>{{ item.reason }}</span>
            </li>
          </ul>
          <p v-if="failures.length > 20" class="import-users__muted">
            {{ t('system.globalSettings.importUsers.moreFailures', { count: failures.length - 20 }) }}
          </p>
        </div>
        <div v-if="credentials.length" class="import-users__credentials">
          <p>{{ t('system.globalSettings.importUsers.credentialsHint', { count: credentials.length }) }}</p>
          <t-button theme="primary" variant="outline" size="small" @click="downloadCredentials">
            <template #icon><t-icon name="download" /></template>
            {{ t('system.globalSettings.importUsers.downloadCredentials') }}
          </t-button>
        </div>
      </template>

      <div class="import-users__footer">
        <t-button variant="outline" :disabled="importing" @click="close">
          {{ phase === 'done' ? t('system.globalSettings.importUsers.close') : t('system.globalSettings.importUsers.cancel') }}
        </t-button>
        <t-button v-if="phase === 'preview'" theme="primary" :disabled="importableCount === 0" @click="startImport">
          {{ t('system.globalSettings.importUsers.startImport', { count: importableCount }) }}
        </t-button>
        <t-button v-if="phase === 'done'" theme="primary" @click="close">
          {{ t('system.globalSettings.importUsers.done') }}
        </t-button>
      </div>
    </div>
  </t-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import * as XLSX from 'xlsx'
import { MessagePlugin } from 'tdesign-vue-next'
import { useI18n } from 'vue-i18n'
import { createSystemUser } from '@/api/system'

const props = defineProps<{ visible: boolean; active: boolean }>()
const emit = defineEmits<{ 'update:visible': [boolean]; imported: []; announced: [string] }>()
const { t } = useI18n()

type ParsedRow = {
  key: number
  username: string
  email: string
  password: string
  errors: string[]
}

type Credential = { username: string; email: string; password: string }
type Failure = { username: string; email: string; reason: string }

const FILE_ACCEPT = ['.xlsx', '.xls', '.csv']
const CONCURRENCY = 3
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const fileInput = ref<HTMLInputElement | null>(null)
const dragActive = ref(false)
const parseError = ref('')
const phase = ref<'idle' | 'preview' | 'importing' | 'done'>('idle')
const rows = ref<ParsedRow[]>([])
const importing = ref(false)

const progress = ref({ done: 0, total: 0 })
const result = ref({ created: 0, exists: 0, failed: 0 })
const failures = ref<Failure[]>([])
const credentials = ref<Credential[]>([])

const importableCount = computed(() => rows.value.filter((row) => row.errors.length === 0).length)
const percentage = computed(() => {
  if (!progress.value.total) return 0
  return Math.round((progress.value.done / progress.value.total) * 100)
})
const previewRows = computed(() => rows.value.slice(0, 300))
const columns = computed(() => [
  { colKey: 'index', title: '#', width: 56 },
  { colKey: 'username', title: t('system.globalSettings.importUsers.colName'), minWidth: 150 },
  { colKey: 'email', title: t('system.globalSettings.importUsers.colEmail'), minWidth: 220 },
  { colKey: 'password', title: t('system.globalSettings.importUsers.colPassword'), width: 130 },
  { colKey: 'state', title: t('system.globalSettings.importUsers.colState'), minWidth: 170 },
])

function rowClassName({ row }: { row: ParsedRow }) {
  return row.errors.length ? 'import-users__row--invalid' : ''
}

function cloneVisible(value: boolean) {
  emit('update:visible', value)
}

function reset() {
  phase.value = 'idle'
  rows.value = []
  parseError.value = ''
  result.value = { created: 0, exists: 0, failed: 0 }
  failures.value = []
  credentials.value = []
  progress.value = { done: 0, total: 0 }
  if (fileInput.value) fileInput.value.value = ''
}

function close() {
  if (importing.value) return
  const imported = phase.value === 'done' && result.value.created > 0
  cloneVisible(false)
  if (imported) emit('imported')
  reset()
}

function openDialog() {
  if (!props.active) return
  cloneVisible(true)
}

function pickFile() {
  fileInput.value?.click()
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) void parseFile(file)
}

function onDrop(event: DragEvent) {
  dragActive.value = false
  const file = event.dataTransfer?.files?.[0]
  if (!file) return
  void parseFile(file)
}

/** 表头兼容：中英文写法都可能出现，统一成内部字段名。 */
function normalizeHeader(raw: unknown): string {
  const text = String(raw ?? '').trim().toLowerCase().replace(/\s|\*|（.*?）|\(.*?\)/g, '')
  if (['用户名', '账号', '姓名', '名字', 'name', 'username', 'user', '员工姓名'].includes(text)) return 'username'
  if (['邮箱', '邮件', '电子邮箱', 'email', 'mail', '企业邮箱', '邮箱地址'].includes(text)) return 'email'
  if (['密码', '初始密码', 'password', 'pwd', '登录密码'].includes(text)) return 'password'
  return ''
}

async function parseFile(file: File) {
  parseError.value = ''
  const lower = file.name.toLowerCase()
  if (!FILE_ACCEPT.some((ext) => lower.endsWith(ext))) {
    parseError.value = t('system.globalSettings.importUsers.errFileType')
    return
  }
  try {
    const buffer = await file.arrayBuffer()
    const workbook = XLSX.read(buffer, { type: 'array' })
    const sheetName = workbook.SheetNames[0]
    if (!sheetName) {
      parseError.value = t('system.globalSettings.importUsers.errEmpty')
      return
    }
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
      header: 1,
      blankrows: false,
      defval: '',
    })
    if (!matrix.length) {
      parseError.value = t('system.globalSettings.importUsers.errEmpty')
      return
    }

    const headerIndex = matrix.findIndex((line) =>
      (line || []).some((cell) => normalizeHeader(cell) !== ''),
    )
    if (headerIndex < 0) {
      parseError.value = t('system.globalSettings.importUsers.errNoHeader')
      return
    }

    const mapping: Record<string, number> = {}
    ;(matrix[headerIndex] || []).forEach((cell, index) => {
      const field = normalizeHeader(cell)
      if (field && mapping[field] === undefined) mapping[field] = index
    })
    if (mapping.username === undefined || mapping.email === undefined) {
      parseError.value = t('system.globalSettings.importUsers.errNoColumn')
      return
    }

    const seenEmails = new Set<string>()
    const parsed: ParsedRow[] = []
    matrix.slice(headerIndex + 1).forEach((line) => {
      const pick = (field: string) => String(line?.[mapping[field]] ?? '').trim()
      const username = pick('username')
      const email = pick('email')
      const password = pick('password')
      if (!username && !email) return

      const errors: string[] = []
      if (!username) errors.push(t('system.globalSettings.importUsers.errNameRequired'))
      else if (username.length < 2 || username.length > 50) errors.push(t('system.globalSettings.importUsers.errNameLength'))
      if (!email) errors.push(t('system.globalSettings.importUsers.errEmailRequired'))
      else if (!EMAIL_RE.test(email)) errors.push(t('system.globalSettings.importUsers.errEmailFormat'))
      else if (seenEmails.has(email.toLowerCase())) errors.push(t('system.globalSettings.importUsers.errDuplicate'))
      if (email) seenEmails.add(email.toLowerCase())
      if (password && password.length < 8) errors.push(t('system.globalSettings.importUsers.errPasswordLength'))

      parsed.push({ key: parsed.length, username, email, password, errors })
    })

    if (!parsed.length) {
      parseError.value = t('system.globalSettings.importUsers.errEmpty')
      return
    }
    rows.value = parsed
    phase.value = 'preview'
  } catch (error: any) {
    parseError.value = error?.message || t('system.globalSettings.importUsers.errParse')
  }
}

function downloadTemplate() {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['姓名', '邮箱', '密码'],
    ['张三', 'zhangsan@example.com', ''],
    ['李四', 'lisi@example.com', 'Leixi@2026'],
  ])
  sheet['!cols'] = [{ wch: 16 }, { wch: 30 }, { wch: 18 }]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, '员工名单')
  XLSX.writeFile(book, '员工导入模板.xlsx')
}

async function importOne(row: ParsedRow) {
  try {
    const payload: { username: string; email: string; password?: string } = {
      username: row.username,
      email: row.email,
    }
    // 留空 => 让服务端生成一次性密码，导入后统一导出，避免弱口令。
    if (row.password) payload.password = row.password
    const response = await createSystemUser(payload)
    if (response.created) {
      result.value.created += 1
      if (response.generated_password) {
        credentials.value.push({ username: row.username, email: row.email, password: response.generated_password })
      }
    } else {
      result.value.exists += 1
    }
  } catch (error: any) {
    result.value.failed += 1
    failures.value.push({
      username: row.username,
      email: row.email,
      reason: error?.response?.data?.error || error?.message || t('system.globalSettings.importUsers.errCreate'),
    })
  } finally {
    progress.value.done += 1
  }
}

async function startImport() {
  const queue = rows.value.filter((row) => row.errors.length === 0)
  if (!queue.length) return
  phase.value = 'importing'
  importing.value = true
  progress.value = { done: 0, total: queue.length }
  result.value = { created: 0, exists: 0, failed: 0 }
  failures.value = []
  credentials.value = []

  for (let i = 0; i < queue.length; i += CONCURRENCY) {
    const batch = queue.slice(i, i + CONCURRENCY)
    await Promise.all(batch.map((row) => importOne(row)))
  }

  importing.value = false
  phase.value = 'done'
  const message = t('system.globalSettings.importUsers.resultToast', {
    created: result.value.created,
    failed: result.value.failed,
  })
  if (result.value.created > 0) MessagePlugin.success(message)
  else MessagePlugin.warning(message)
  emit('announced', message)
}

function downloadCredentials() {
  const sheet = XLSX.utils.json_to_sheet(
    credentials.value.map((item) => ({ 姓名: item.username, 邮箱: item.email, 初始密码: item.password })),
  )
  sheet['!cols'] = [{ wch: 16 }, { wch: 30 }, { wch: 20 }]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, '账号密码')
  XLSX.writeFile(book, `员工初始密码-${new Date().toISOString().slice(0, 10)}.xlsx`)
}
</script>

<style lang="less" scoped>
.import-users {
  &__file-input {
    display: none;
  }

  &__dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 26px 16px;
    border: 1px dashed var(--td-component-stroke);
    border-radius: 8px;
    background: var(--td-bg-color-container-hover);
    color: var(--td-text-color-secondary);
    cursor: pointer;
    transition: border-color 0.2s ease, background 0.2s ease;

    &:hover,
    &.is-active {
      border-color: var(--td-brand-color);
      background: var(--td-brand-color-light);
    }
  }

  &__drop-title {
    margin: 4px 0 0;
    font-size: 14px;
    font-weight: 500;
    color: var(--td-text-color-primary);
  }

  &__drop-hint {
    margin: 0 0 6px;
    font-size: 12px;
    color: var(--td-text-color-placeholder);
  }

  &__template-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    flex-wrap: wrap;
  }

  &__template-hint {
    font-size: 12px;
    color: var(--td-text-color-placeholder);
  }

  &__summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 4px 0 8px;
    font-size: 13px;
    color: var(--td-text-color-secondary);
  }

  &__summary-actions {
    flex: none;
  }

  &__table {
    border: 1px solid var(--td-component-stroke);
    border-radius: 8px;
    overflow: hidden;

    :deep(.import-users__row--invalid) {
      background: var(--td-error-color-1, rgba(220, 38, 38, 0.06));
    }
  }

  &__muted {
    color: var(--td-text-color-placeholder);
    font-size: 12px;
  }

  &__valid {
    color: var(--td-success-color);
    font-size: 12px;
  }

  &__invalid {
    color: var(--td-error-color);
    font-size: 12px;
  }

  &__progress {
    padding: 18px 0 6px;
  }

  &__progress-text {
    margin: 10px 0 0;
    font-size: 13px;
    color: var(--td-text-color-secondary);
  }

  &__result {
    display: flex;
    gap: 10px;
    margin: 6px 0 10px;
  }

  &__result-item {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 12px 8px;
    border: 1px solid var(--td-component-stroke);
    border-radius: 8px;
    background: var(--td-bg-color-container-hover);
  }

  &__result-num {
    font-size: 22px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;

    &.is-created { color: var(--td-success-color); }
    &.is-exists { color: var(--td-text-color-secondary); }
    &.is-failed { color: var(--td-error-color); }
  }

  &__result-label {
    font-size: 12px;
    color: var(--td-text-color-secondary);
  }

  &__failures {
    margin-bottom: 10px;

    ul {
      margin: 6px 0 0;
      padding-left: 18px;
      max-height: 140px;
      overflow-y: auto;
      font-size: 12px;
      color: var(--td-text-color-secondary);

      li {
        margin-bottom: 4px;

        strong {
          margin-right: 6px;
          color: var(--td-text-color-primary);
          font-weight: 500;
        }
      }
    }
  }

  &__failures-title {
    margin: 0;
    font-size: 13px;
    font-weight: 500;
    color: var(--td-text-color-primary);
  }

  &__credentials {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--td-brand-color-light);
    font-size: 13px;
    color: var(--td-text-color-secondary);
  }

  &__footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }
}
</style>
