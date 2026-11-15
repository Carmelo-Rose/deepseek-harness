/** Persisted Image2 failure sentences map onto locale keys. */
import { describe, expect, it } from 'vitest'
import { image2FailureReasonKey } from '../src/client/failure-copy.ts'

describe('image2FailureReasonKey', () => {
  it('maps the four stored sentences and leaves quota, restart, and stop verbatim', () => {
    expect(image2FailureReasonKey('生图服务还没配置好，请联系管理员')).toBe('failure.reason.config')
    expect(image2FailureReasonKey('当前账号没有可用的生图模型，请联系管理员')).toBe('failure.reason.model')
    expect(image2FailureReasonKey('等待太久没有结果，请重试')).toBe('failure.reason.timeout')
    expect(image2FailureReasonKey('生图服务出错了，请稍后重试')).toBe('failure.reason.other')
    expect(image2FailureReasonKey('生成失败：服务商报错，请稍后再试')).toBe('stored')
    expect(image2FailureReasonKey('服务重启，任务中断，请重试')).toBe('stored')
    expect(image2FailureReasonKey('已停止，未再重试')).toBe('stored')
  })

  it('sends an unknown or empty reason to the generic sentence', () => {
    expect(image2FailureReasonKey('超时')).toBe('failure.reason.other')
    expect(image2FailureReasonKey('503')).toBe('failure.reason.other')
    expect(image2FailureReasonKey(undefined)).toBe('failure.reason.other')
  })
})
