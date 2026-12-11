<template>
  <t-dialog
    v-model:visible="visible"
    :header="t('upload.folderDialogTitle')"
    :footer="false"
    width="560px"
    :close-on-overlay-click="false"
    :destroy-on-close="true"
    @closed="reset"
  >
    <div class="folder-dialog">
      <!-- 待选择：拖拽区 -->
      <div
        v-if="!pendingFiles.length"
        class="folder-dialog__dropzone"
        :class="{
          'folder-dialog__dropzone--active': dragActive,
          'folder-dialog__dropzone--static': !canPickFolder,
        }"
        @click="pickFolder"
        @dragover.prevent="dragActive = true"
        @dragleave.prevent="dragActive = false"
        @drop.prevent="handleDrop"
      >
        <div class="folder-dialog__icon">
          <FolderAddIcon size="26px" stroke-width="1.6" />
        </div>
        <p class="folder-dialog__title">{{ t('upload.folderDropTitle') }}</p>
        <p class="folder-dialog__hint">
          {{ canPickFolder ? t('upload.folderDropHint') : t('upload.folderDropHintDragOnly') }}
        </p>
      </div>

      <!-- 已选择：汇总 -->
      <div v-else class="folder-dialog__summary">
        <div class="folder-dialog__summary-head">
          <div class="folder-dialog__folder-icon">
            <FolderAddIcon size="20px" stroke-width="1.7" />
          </div>
          <div class="folder-dialog__summary-meta">
            <div class="folder-dialog__summary-name">{{ rootName }}</div>
            <div class="folder-dialog__summary-stat">
              {{ t('upload.folderSummary', { count: pendingFiles.length, size: totalSize }) }}
            </div>
          </div>
        </div>

        <ul class="folder-dialog__filelist">
          <li v-for="file in previewFiles" :key="file.key" class="folder-dialog__file">
            <span class="folder-dialog__file-name">{{ file.name }}</span>
            <span class="folder-dialog__file-size">{{ file.size }}</span>
          </li>
        </ul>
        <p v-if="restCount > 0" class="folder-dialog__more">
          {{ t('upload.folderMore', { count: restCount }) }}
        </p>
        <p v-if="skippedCount > 0" class="folder-dialog__skipped">
          {{ t('knowledgeBase.filesSkippedNoEngine', { count: skippedCount }) }}
        </p>
      </div>

      <div class="folder-dialog__footer">
        <t-button theme="default" variant="outline" @click="close">
          {{ t('common.cancel') }}
        </t-button>
        <t-button
          v-if="!pendingFiles.length && canPickFolder"
          theme="primary"
          :disabled="picking"
          @click="pickFolder"
        >
          {{ t('upload.folderPickAction') }}
        </t-button>
        <t-button v-else theme="primary" @click="confirm">
          {{ t('upload.folderConfirm', { count: pendingFiles.length }) }}
        </t-button>
      </div>
    </div>
  </t-dialog>
</template>

<script setup lang="ts">
/**
 * 上传文件夹的站内模态框。
 *
 * 背景：<input type="file" webkitdirectory> 一旦选中目录，Chrome/Edge 会弹出
 * 浏览器自绘的「将 N 个文件上传到此网站?」原生安全提示，样式与系统完全不一致
 * 且无法定制。这里改由站内模态框承担「选目录 → 汇总确认 → 上传」的全过程：
 *   - 拖拽：走 collectDroppedFiles（webkitGetAsEntry 递归遍历），浏览器不弹框；
 *   - 选择文件夹：优先 File System Access API（showDirectoryPicker），同样不弹框；
 *   - 仅当浏览器两者都不支持时，才退回 webkitdirectory 原生选择器。
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { FolderAddIcon } from 'tdesign-icons-vue-next'
import { formatFileSize } from '@/utils/files'
import { collectDroppedFiles, setRelativePath } from '@/views/platform/collectDroppedFiles'
import { filterUploadFiles } from '../utils/uploadSources'

const props = withDefaults(defineProps<{
  visible: boolean
  acceptFileTypes?: string
  supportedFileTypes?: string[]
}>(), {
  acceptFileTypes: '',
  supportedFileTypes: () => [],
})

const emit = defineEmits<{
  'update:visible': [visible: boolean]
  files: [files: File[]]
}>()

const { t } = useI18n()

const visible = computed({
  get: () => props.visible,
  set: (v: boolean) => emit('update:visible', v),
})

const canPickFolder = typeof (window as any).showDirectoryPicker === 'function'
const dragActive = ref(false)
const picking = ref(false)
const pendingFiles = ref<File[]>([])
const skippedCount = ref(0)
const rootName = ref('')

const totalSize = computed(() => formatFileSize(pendingFiles.value.reduce((sum, f) => sum + f.size, 0)) || '0 B')
const previewFiles = computed(() => pendingFiles.value.slice(0, 5).map(file => {
  const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
  return {
    key: `${path}-${file.size}`,
    // 文件夹名已在标题处展示，列表里只保留其内部的相对路径
    name: rootName.value && path.startsWith(`${rootName.value}/`) ? path.slice(rootName.value.length + 1) : path,
    size: formatFileSize(file.size) || '0 B',
  }
}))
const restCount = computed(() => Math.max(0, pendingFiles.value.length - previewFiles.value.length))

const close = () => {
  visible.value = false
}

const reset = () => {
  pendingFiles.value = []
  skippedCount.value = 0
  rootName.value = ''
  dragActive.value = false
  picking.value = false
}

/** 统一过滤 + 生成汇总；返回有效文件数 */
const applyFiles = (files: File[], folderName: string) => {
  if (!files.length) return
  const result = filterUploadFiles(files, {
    supportedFileTypes: props.supportedFileTypes,
    fromFolder: true,
    multiFile: true,
  })
  skippedCount.value = result.skippedCount
  pendingFiles.value = result.validFiles
  rootName.value = folderName || files[0]?.webkitRelativePath?.split('/')[0] || ''
}

const handleDrop = async (event: DragEvent) => {
  dragActive.value = false
  const files = await collectDroppedFiles(event)
  if (!files.length) return
  applyFiles(files, files[0]?.webkitRelativePath?.split('/')[0] || '')
}

const readDirectoryHandle = async (handle: any, path: string): Promise<File[]> => {
  const out: File[] = []
  for await (const entry of handle.values()) {
    if (!entry || entry.name?.startsWith('.')) continue
    if (entry.kind === 'directory') {
      out.push(...await readDirectoryHandle(entry, `${path}/${entry.name}`))
    } else if (entry.kind === 'file') {
      const file: File = await entry.getFile()
      setRelativePath(file, `${path}/${file.name}`)
      out.push(file)
    }
  }
  return out
}

const pickFolder = async () => {
  if (picking.value) return
  const picker = (window as any).showDirectoryPicker
  if (typeof picker === 'function') {
    picking.value = true
    try {
      const handle = await picker.call(window, { mode: 'read' })
      const files = await readDirectoryHandle(handle, handle.name)
      applyFiles(files, handle.name)
    } catch {
      // 用户取消选择（AbortError），保持当前状态
    } finally {
      picking.value = false
    }
    return
  }
}

const confirm = () => {
  if (!pendingFiles.value.length) return
  emit('files', pendingFiles.value)
  visible.value = false
}
</script>

<style lang="less" scoped>
.folder-dialog {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-top: 4px;

  &__dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 28px 20px 24px;
    border: 1px dashed var(--td-component-stroke);
    border-radius: var(--td-radius-medium);
    background: var(--td-bg-color-container-hover);
    cursor: pointer;
    transition: border-color 0.2s, background-color 0.2s;

    &:hover,
    &--active {
      border-color: var(--td-brand-color);
      background: var(--td-brand-color-light);
    }

    &--static {
      cursor: default;

      &:hover {
        border-color: var(--td-component-stroke);
        background: var(--td-bg-color-container-hover);
      }
    }
  }

  &__icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 52px;
    height: 52px;
    margin-bottom: 4px;
    border-radius: 50%;
    background: var(--td-bg-color-container);
    color: var(--td-brand-color);
    box-shadow: var(--td-shadow-1);
  }

  &__title {
    margin: 0;
    font-size: var(--td-font-size-body-large);
    font-weight: 500;
    color: var(--td-text-color-primary);
  }

  &__hint {
    margin: 0 0 10px;
    font-size: var(--td-font-size-body-small);
    color: var(--td-text-color-placeholder);
  }

  &__summary {
    border: 1px solid var(--td-component-stroke);
    border-radius: var(--td-radius-medium);
    overflow: hidden;
  }

  &__summary-head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 16px;
    background: var(--td-bg-color-container-hover);
    border-bottom: 1px solid var(--td-component-stroke);
  }

  &__folder-icon {
    display: flex;
    align-items: center;
    color: var(--td-brand-color);
  }

  &__summary-meta {
    min-width: 0;
  }

  &__summary-name {
    font-size: var(--td-font-size-body-medium);
    font-weight: 500;
    color: var(--td-text-color-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__summary-stat {
    margin-top: 2px;
    font-size: var(--td-font-size-body-small);
    color: var(--td-text-color-placeholder);
    font-variant-numeric: tabular-nums;
  }

  &__filelist {
    list-style: none;
    margin: 0;
    padding: 8px 16px;
  }

  &__file {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 5px 0;
    font-size: var(--td-font-size-body-small);
  }

  &__file-name {
    flex: 1;
    min-width: 0;
    color: var(--td-text-color-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__file-size {
    flex: none;
    color: var(--td-text-color-placeholder);
    font-variant-numeric: tabular-nums;
  }

  &__more,
  &__skipped {
    margin: 0;
    padding: 0 16px 10px;
    font-size: var(--td-font-size-body-small);
    color: var(--td-text-color-placeholder);
  }

  &__skipped {
    color: var(--td-warning-color);
  }

  &__footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
}
</style>
