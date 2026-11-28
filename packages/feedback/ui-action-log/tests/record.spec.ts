/** The browser helper reports one gesture and never throws. */

import { describe, expect, it, vi } from 'vitest'
import { createUiActionRecorder, logUiAction, uiActionRecorderFrom, uiActionSender, uiActionTarget, type UiActionRecordRequest } from '../src/record.ts'

describe('createUiActionRecorder', () => {
  it('sends one request for one call', async () => {
    const sent: UiActionRecordRequest[] = []
    const recordUiAction = createUiActionRecorder(async (request) => { sent.push(request) })
    recordUiAction('image2', 'retry', 'job_abc')
    recordUiAction('image2', 'edit')
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(sent.map(request => ({ plugin: request.plugin, action: request.action, target: request.target })))
      .toEqual([
        { plugin: 'image2', action: 'retry', target: 'job_abc' },
        { plugin: 'image2', action: 'edit', target: undefined },
      ])
    expect(sent[0]?.at).toEqual(expect.any(Number))
  })

  it('does not throw when the sender throws or rejects', async () => {
    const throwing = createUiActionRecorder(() => { throw new Error('remote missing') })
    expect(() => { throwing('image2', 'storyboard') }).not.toThrow()
    const rejecting = createUiActionRecorder(() => Promise.reject(new Error('disk full')))
    expect(() => { rejecting('image2', 'retry', 'job_abc') }).not.toThrow()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
  })
})

describe('uiActionTarget', () => {
  it('keeps a short id and drops a path', () => {
    expect(uiActionTarget('job_abc')).toBe('job_abc')
    expect(uiActionTarget('a'.repeat(65))).toBeUndefined()
    expect(uiActionTarget('../secret')).toBeUndefined()
    expect(uiActionTarget(undefined)).toBeUndefined()
  })
})

describe('uiActionRecorderFrom', () => {
  it('uses a mounted remote and ignores a context that cannot read one', async () => {
    const sent: UiActionRecordRequest[] = []
    const mounted = uiActionRecorderFrom({
      get: () => ({ uiActionLog: { record: async (request: UiActionRecordRequest) => { sent.push(request) } } }),
    })
    mounted('image2', 'retry', 'job_abc')
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(sent.map(request => request.action)).toEqual(['retry'])
    expect(() => { uiActionRecorderFrom({})('image2', 'edit') }).not.toThrow()
    expect(() => { uiActionRecorderFrom({ get: () => { throw new Error('no remote') } })('image2', 'open') }).not.toThrow()
    expect(() => { uiActionRecorderFrom({ get: () => 1 })('image2', 'open') }).not.toThrow()
  })
})

describe('logUiAction', () => {
  it('calls a mounted recorder and skips a missing one', () => {
    const record = vi.fn()
    logUiAction(undefined, 'image2', 'retry')
    logUiAction(record, 'image2', 'edit', 'job_abc')
    expect(record).toHaveBeenCalledExactlyOnceWith('image2', 'edit', 'job_abc')
  })
})

describe('uiActionSender', () => {
  it('resolves when the namespace is absent and forwards when it is mounted', async () => {
    await expect(uiActionSender(undefined)({ plugin: 'image2', action: 'retry' })).resolves.toBeUndefined()
    await expect(uiActionSender({})({ plugin: 'image2', action: 'retry' })).resolves.toBeUndefined()
    await expect(uiActionSender({ uiActionLog: null })({ plugin: 'image2', action: 'retry' })).resolves.toBeUndefined()
    await expect(uiActionSender({ uiActionLog: {} })({ plugin: 'image2', action: 'retry' })).resolves.toBeUndefined()
    await expect(uiActionSender({ uiActionLog: { record: 'nope' } })({ plugin: 'image2', action: 'retry' })).resolves.toBeUndefined()
    await expect(uiActionSender({ uiActionLog: { record: () => undefined } })({ plugin: 'image2', action: 'retry' })).resolves.toBeUndefined()
    const seen: UiActionRecordRequest[] = []
    const remote = { uiActionLog: { record: (request: UiActionRecordRequest) => { seen.push(request); return Promise.resolve() } } }
    await uiActionSender(remote)({ plugin: 'image2', action: 'edit' })
    expect(seen).toEqual([{ plugin: 'image2', action: 'edit' }])
  })
})
