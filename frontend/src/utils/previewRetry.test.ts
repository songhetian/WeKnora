// 运行：npx tsx --test src/utils/previewRetry.test.ts
import assert from 'node:assert/strict'
import test from 'node:test'
import { PREVIEW_RETRY_DELAYS_MS, isRetryablePreviewError } from './previewRetry.ts'

test('无 status 的失败视为网络类，需要重试', () => {
  // utils/request.ts 在 !error.response 时只透出 message，正是这个形状。
  assert.equal(isRetryablePreviewError({ message: '网络错误，请检查您的网络连接' }), true)
  assert.equal(isRetryablePreviewError({ message: '请求超时，文件较大或网络较慢时请稍后重试' }), true)
})

test('5xx 视为瞬时故障，需要重试', () => {
  assert.equal(isRetryablePreviewError({ status: 500 }), true)
  assert.equal(isRetryablePreviewError({ status: 502 }), true)
  assert.equal(isRetryablePreviewError({ status: 503 }), true)
  assert.equal(isRetryablePreviewError({ status: 504 }), true)
})

test('501 与 4xx 不重试', () => {
  assert.equal(isRetryablePreviewError({ status: 501 }), false)
  assert.equal(isRetryablePreviewError({ status: 400 }), false)
  assert.equal(isRetryablePreviewError({ status: 403 }), false)
  assert.equal(isRetryablePreviewError({ status: 404 }), false)
  assert.equal(isRetryablePreviewError({ status: 429 }), false)
})

test('非对象输入不重试', () => {
  assert.equal(isRetryablePreviewError(null), false)
  assert.equal(isRetryablePreviewError(undefined), false)
  assert.equal(isRetryablePreviewError('boom'), false)
  assert.equal(isRetryablePreviewError(0), false)
})

test('重试节奏有限次且递增', () => {
  // 次数决定最坏等待时间：0.4 + 1.2 秒，加上三次请求本身，用户仍愿等。
  assert.equal(PREVIEW_RETRY_DELAYS_MS.length, 2)
  assert.ok(PREVIEW_RETRY_DELAYS_MS[1] > PREVIEW_RETRY_DELAYS_MS[0])
})
