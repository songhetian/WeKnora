<!--
  CitationCopyLayer: 全局的「干净复制」层。

  回答正文里的引用是渲染期插入的行内芯片（`.citation`，内容是来源文件名），
  它们和正文共用同一个 DOM 流，因此：
    1. 鼠标选中一段话按 Ctrl+C，浏览器会把芯片里的文件名一起写进剪贴板；
    2. 想只复制某一句时，只能靠手动拖选，容易多选或少选。

  这一层统一处理两件事，覆盖普通问答与 Agent 回答两种渲染路径：
    - 拦截文档级 copy：把克隆选区里的引用芯片摘掉再写剪贴板；
    - 悬停在段落/引用块/列表/表格上时浮出「复制本段」按钮，一键只复制这一块。
-->
<template>
  <button
    v-if="visible"
    class="citation-copy-float"
    :style="floatStyle"
    type="button"
    :title="t('chat.copyBlock')"
    :aria-label="t('chat.copyBlock')"
    @mousedown.prevent
    @click.stop="copyCurrentBlock"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="5.2" y="2.2" width="8" height="9.6" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.2" />
      <path d="M10.8 12.2v1.2a1.4 1.4 0 0 1-1.4 1.4H4.2a1.4 1.4 0 0 1-1.4-1.4V6.6a1.4 1.4 0 0 1 1.4-1.4h1.2"
        fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
    </svg>
  </button>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { copyWithToast } from '@/utils/clipboard'

/** 只有这些容器里的内容才参与「干净复制」，避免影响输入框与代码编辑器。 */
const CONTENT_SELECTOR = '.markdown-content, .answer-content, .ai-markdown-template'
const BLOCK_SELECTOR = 'p, blockquote, li, pre, h1, h2, h3, h4, h5, h6, td'
const CHIP_SELECTOR = '.citation, .citation-tip, .citation-icon, .citation-text'

const { t } = useI18n()
const visible = ref(false)
const position = ref({ top: 0, left: 0 })
let target: HTMLElement | null = null
let frame = 0

const floatStyle = computed(() => ({
  top: `${position.value.top}px`,
  left: `${position.value.left}px`,
}))

function hide() {
  visible.value = false
  target = null
}

function contentOf(node: Element | null): Element | null {
  return node ? node.closest(CONTENT_SELECTOR) : null
}

function resolveBlock(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null
  const content = contentOf(node)
  if (!content) return null
  const block = node.closest(BLOCK_SELECTOR) as HTMLElement | null
  if (!block || !content.contains(block)) return null
  // 只认最外层块：<blockquote><p> 这种嵌套不要重复浮按钮。
  const parentBlock = block.parentElement?.closest(BLOCK_SELECTOR)
  if (parentBlock) return null
  return block
}

function onMouseMove(event: MouseEvent) {
  if (frame) return
  frame = window.requestAnimationFrame(() => {
    frame = 0
    const block = resolveBlock(event.target)
    if (!block) {
      const onButton = event.target instanceof Element && event.target.closest('.citation-copy-float')
      if (!onButton) hide()
      return
    }
    const box = block.getBoundingClientRect()
    if (box.width < 56 || box.height < 18) {
      hide()
      return
    }
    target = block
    // 放在段落左侧的留白里，避免压住最后一行的文字；左侧确实没有空间时
    // 再退回右边缘（例如表格里靠左的内容）。
    const leftCandidate = box.left - 32
    position.value = {
      top: box.top + 2,
      left: leftCandidate > 8 ? leftCandidate : Math.min(box.left + box.width - 30, window.innerWidth - 40),
    }
    visible.value = true
  })
}

function onScroll() {
  hide()
}

/** 把节点转成可粘贴文本：去掉来源芯片与 KaTeX 的 MathML 副本。 */
function toPlainText(node: Node): string {
  const holder = document.createElement('div')
  holder.appendChild(node.cloneNode(true))
  holder.querySelectorAll(CHIP_SELECTOR).forEach((el) => el.remove())
  holder.querySelectorAll('.katex-mathml').forEach((el) => el.remove())
  return (holder.textContent || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function copyCurrentBlock() {
  if (!target) return
  const text = toPlainText(target)
  hide()
  if (!text) return
  await copyWithToast(text, 'common.copySuccess', 'common.copyFailed')
}

/**
 * 文档级 copy 拦截：选区只要落在回答正文里，就先把芯片摘掉再交给剪贴板。
 * 用捕获阶段，赶在浏览器序列化选区之前。
 */
function onCopy(event: ClipboardEvent) {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return
  const anchor = selection.anchorNode
  const focus = selection.focusNode
  if (!anchor || !focus) return
  if (!contentOf(anchor instanceof Element ? anchor : anchor.parentElement)) {
    if (!contentOf(focus instanceof Element ? focus : focus.parentElement)) return
  }
  if (!event.clipboardData) return

  const holder = document.createElement('div')
  holder.appendChild(selection.getRangeAt(0).cloneContents())
  holder.querySelectorAll(CHIP_SELECTOR).forEach((el) => el.remove())
  holder.querySelectorAll('.katex-mathml').forEach((el) => el.remove())

  const plain = toPlainText(holder)
  if (!plain) return
  event.clipboardData.setData('text/plain', plain)
  event.clipboardData.setData('text/html', holder.innerHTML)
  event.preventDefault()
}

onMounted(() => {
  document.addEventListener('mousemove', onMouseMove, { passive: true })
  document.addEventListener('copy', onCopy, true)
  window.addEventListener('scroll', onScroll, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('copy', onCopy, true)
  window.removeEventListener('scroll', onScroll, true)
  if (frame) cancelAnimationFrame(frame)
})
</script>

<style scoped>
.citation-copy-float {
  position: fixed;
  z-index: 2000;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--td-component-stroke);
  border-radius: 6px;
  background: var(--td-bg-color-container);
  color: var(--td-text-color-secondary);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  cursor: pointer;
  opacity: 0.86;
  transition: opacity 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.citation-copy-float:hover {
  opacity: 1;
  color: var(--td-brand-color);
  border-color: var(--td-brand-color);
}

.citation-copy-float svg {
  width: 14px;
  height: 14px;
}
</style>
