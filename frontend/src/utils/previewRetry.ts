// 预览请求的瞬时失败判定与重试节奏。
//
// 文件预览是一次性把整份原文拉进内存的请求，链路比普通 JSON 调用长得多：
// 浏览器 → nginx → app → 对象存储。任何一环抖动都会让响应中途断掉，而
// 此时 200 头已经发出（proxy_buffering off 边收边转），浏览器只能报网络
// 错误。这类失败与「文件不存在」「没有权限」性质完全不同：前者重试一次
// 基本就能恢复，后者重试只是白等。所以重试前必须先分类。
//
// 判定依赖 utils/request.ts 的响应拦截器实际产出的对象形状：
//   - 请求未拿到响应（断网、超时、响应被截断）→ 只带 message，没有 status
//   - 服务端 4xx / 5xx → 走 withHttpStatus，带 status
// 因此「没有 status」就是网络类失败的可靠信号。

/** 重试间隔。两次足够覆盖单次抖动，又不会让用户干等太久。 */
export const PREVIEW_RETRY_DELAYS_MS: readonly number[] = [400, 1200]

/**
 * 该失败是否值得重试。
 *
 * - 无 status：请求根本没拿到完整响应（断网、超时、chunked 截断）。重试。
 * - 5xx：网关或上游瞬时故障。重试。
 * - 4xx：文件不存在、没权限、参数错。重试无意义，直接报给用户。
 */
export function isRetryablePreviewError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const status = (error as { status?: unknown }).status
  if (typeof status !== 'number') return true
  if (status < 500) return false
  // 501 是「服务端不支持该能力」，不是瞬时故障。
  return status !== 501
}
