/** Classification and reader-facing sentences for an Image2 failure. */
import { describe, expect, it } from 'vitest'
import {
  IMAGE2_FAILURE_REASON_CONFIG,
  IMAGE2_FAILURE_REASON_MODEL,
  IMAGE2_FAILURE_REASON_OTHER,
  IMAGE2_FAILURE_REASON_TIMEOUT,
  image2FailureCategory,
  image2FailureReason,
  image2SetupCategory,
  presentImage2Failure,
} from '../src/setup-failure.ts'

describe('image2FailureCategory', () => {
  it('names a missing address, a missing key, and a missing model', () => {
    expect(image2FailureCategory({
      error: 'image-generation: baseUrl is not configured; set MONO_IMAGE_BASE_URL',
    })).toBe('missing-config')
    expect(image2FailureCategory({ error: 'image-generation: missing API key' })).toBe('missing-credential')
    expect(image2FailureCategory({ error: 'image2: this account has no image model available' }))
      .toBe('model-unavailable')
  })

  it('names a permission refusal and a timeout, and leaves quota and stop alone', () => {
    expect(image2FailureCategory({ error: 'image2: 8 images per run is not available on this account' }))
      .toBe('not-permitted')
    expect(image2FailureCategory({ error: '图片生成任务超时', errorCode: 'deadline-exceeded' })).toBe('timeout')
    expect(image2FailureCategory({ error: '生成失败：服务商报错，请稍后再试', errorSource: 'quota' })).toBeUndefined()
    expect(image2FailureCategory({ error: '服务重启，任务中断，请重试' })).toBeUndefined()
    expect(image2FailureCategory({ error: '已停止，未再重试' })).toBeUndefined()
    expect(image2FailureCategory({})).toBeUndefined()
  })

  it('sends an unknown vendor line to the generic sentence', () => {
    expect(image2FailureCategory({ error: '401 unauthorized', errorSource: 'vendor' })).toBe('other')
    expect(image2FailureReason('other')).toBe(IMAGE2_FAILURE_REASON_OTHER)
    expect(image2FailureReason('not-permitted')).toBe(IMAGE2_FAILURE_REASON_OTHER)
    expect(image2FailureReason('missing-config')).toBe(IMAGE2_FAILURE_REASON_CONFIG)
    expect(image2FailureReason('missing-credential')).toBe(IMAGE2_FAILURE_REASON_CONFIG)
    expect(image2FailureReason('model-unavailable')).toBe(IMAGE2_FAILURE_REASON_MODEL)
    expect(image2FailureReason('timeout')).toBe(IMAGE2_FAILURE_REASON_TIMEOUT)
  })
})

describe('presentImage2Failure', () => {
  it('keeps a final sentence and drops the raw source on a rewrite', () => {
    expect(presentImage2Failure({ error: IMAGE2_FAILURE_REASON_TIMEOUT, errorSource: 'vendor' }))
      .toEqual({ error: IMAGE2_FAILURE_REASON_TIMEOUT, category: undefined, passthrough: false })
    expect(presentImage2Failure({
      error: 'busy', errorCode: '503', errorSource: 'vendor',
    })).toEqual({ error: IMAGE2_FAILURE_REASON_OTHER, category: 'other', passthrough: false })
    expect(presentImage2Failure({ error: '服务重启，任务中断，请重试', errorSource: 'local' })?.passthrough)
      .toBe(true)
  })

  it('opens a card only for a setup category', () => {
    expect(image2SetupCategory(new Error('image-generation: missing API key'))).toBe('missing-credential')
    expect(image2SetupCategory(new Error('image2: prompt must be 1..4000 characters'))).toBeUndefined()
    expect(image2SetupCategory(new Error('图片生成任务超时'))).toBeUndefined()
  })
})
