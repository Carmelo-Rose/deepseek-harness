import { describe, expect, it, vi } from 'vitest'
import { stubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import { ComposerToolPreferences } from '../src/client/composer/tool-preferences.ts'
import type { ConversationSettings } from '../src/submission-settings.ts'

function readyHost(ids: string[] = []): ReturnType<typeof stubConfigForm<ConversationSettings>> {
  const host = stubConfigForm<ConversationSettings>()
  host.publish({
    status: 'ready', value: { pinnedToolIds: ids, busyEnter: 'queue' },
    base: { pinnedToolIds: [] }, user: { pinnedToolIds: ids }, writable: true,
  })
  return host
}

describe('ComposerToolPreferences', () => {
  it('adopts accepted values and keeps unknown ids when pinning or unpinning', async () => {
    const host = stubConfigForm<ConversationSettings>()
    const preferences = new ComposerToolPreferences(host.scope)
    expect(preferences.snapshot.getSnapshot()).toEqual({ ids: [], status: 'loading', writable: false, busy: false })
    await preferences.setPinned('tool-a', true)
    await preferences.reset()
    expect(host.set).not.toHaveBeenCalled()
    expect(host.unset).not.toHaveBeenCalled()

    host.publish({ status: 'ready', value: { pinnedToolIds: ['unknown', 'tool-a'], busyEnter: 'queue' }, writable: true })
    expect(preferences.snapshot.getSnapshot().ids).toEqual(['unknown', 'tool-a'])

    vi.spyOn(host.scope, 'set').mockImplementation(async (_field, value) => {
      host.publish({ value: { pinnedToolIds: value as string[], busyEnter: 'queue' } })
      return true
    })
    await preferences.setPinned('tool-b', true)
    expect(host.set).toHaveBeenCalledWith('pinnedToolIds', ['unknown', 'tool-a', 'tool-b'])
    expect(preferences.snapshot.getSnapshot().ids).toEqual(['unknown', 'tool-a', 'tool-b'])
    await preferences.setPinned('tool-a', false)
    expect(host.set).toHaveBeenLastCalledWith('pinnedToolIds', ['unknown', 'tool-b'])
    expect(preferences.snapshot.getSnapshot().ids).toEqual(['unknown', 'tool-b'])
    const writes = host.set.mock.calls.length
    await preferences.setPinned('tool-b', true)
    await preferences.setPinned('not-pinned', false)
    expect(host.set).toHaveBeenCalledTimes(writes)
    preferences.dispose()
  })

  it('holds accepted ids while a write is pending and locks later mutations', async () => {
    const host = readyHost(['unknown', 'tool-a'])
    const preferences = new ComposerToolPreferences(host.scope)
    const pending = Promise.withResolvers<boolean>()
    host.set.mockReturnValue(pending.promise)

    const save = preferences.setPinned('tool-b', true)
    expect(preferences.snapshot.getSnapshot()).toMatchObject({ ids: ['unknown', 'tool-a'], busy: true })
    await preferences.setPinned('tool-c', true)
    await preferences.reset()
    expect(host.set).toHaveBeenCalledTimes(1)
    expect(host.unset).not.toHaveBeenCalled()

    host.publish({ value: { pinnedToolIds: ['unknown', 'tool-a', 'tool-b'], busyEnter: 'queue' } })
    pending.resolve(true)
    await save
    expect(preferences.snapshot.getSnapshot()).toMatchObject({ ids: ['unknown', 'tool-a', 'tool-b'], busy: false })
    expect(preferences.notices.getSnapshot()).toMatchObject({ kind: 'saved', sequence: 1 })
    preferences.dispose()
  })

  it('writes an explicit empty list when the last pin is removed', async () => {
    const host = readyHost(['only-tool'])
    const preferences = new ComposerToolPreferences(host.scope)
    vi.spyOn(host.scope, 'set').mockImplementation(async (_field, value) => {
      host.publish({ value: { pinnedToolIds: value as string[], busyEnter: 'queue' } })
      return true
    })
    await preferences.setPinned('only-tool', false)
    expect(host.set).toHaveBeenCalledWith('pinnedToolIds', [])
    expect(preferences.snapshot.getSnapshot().ids).toEqual([])
    preferences.dispose()
  })

  it.each([
    ['refusal', async (host: ReturnType<typeof stubConfigForm<ConversationSettings>>) => {
      vi.spyOn(host.scope, 'set').mockImplementation(async () => {
        host.publish({ value: { pinnedToolIds: ['server-value'], busyEnter: 'queue' } })
        return false
      })
    }],
    ['transport error', async (host: ReturnType<typeof stubConfigForm<ConversationSettings>>) => {
      host.set.mockRejectedValue(new Error('private transport detail'))
    }],
  ])('recovers accepted state and reports a %s without leaking its details', async (_kind, configure) => {
    const host = readyHost(['old'])
    const preferences = new ComposerToolPreferences(host.scope)
    await configure(host)
    await preferences.setPinned('new', true)
    expect(preferences.snapshot.getSnapshot().busy).toBe(false)
    if (_kind === 'refusal') expect(preferences.snapshot.getSnapshot().ids).toEqual(['server-value'])
    else expect(preferences.snapshot.getSnapshot().ids).toEqual(['old'])
    expect(preferences.notices.getSnapshot()).toEqual({ kind: 'failed', sequence: 1 })
    preferences.clearNotice(0)
    expect(preferences.notices.getSnapshot()).not.toBeNull()
    preferences.clearNotice(1)
    expect(preferences.notices.getSnapshot()).toBeNull()
    preferences.clearNotice(1)
    expect(preferences.notices.getSnapshot()).toBeNull()
    preferences.dispose()
  })

  it('unsets the override to adopt composition defaults', async () => {
    const host = readyHost(['custom'])
    const preferences = new ComposerToolPreferences(host.scope)
    vi.spyOn(host.scope, 'unset').mockImplementation(async () => {
      host.publish({
        value: { pinnedToolIds: ['default-tool'], busyEnter: 'queue' },
        base: { pinnedToolIds: ['default-tool'] }, user: {},
      })
      return true
    })
    await preferences.reset()
    expect(host.unset).toHaveBeenCalledWith('pinnedToolIds')
    expect(preferences.snapshot.getSnapshot().ids).toEqual(['default-tool'])
    expect(preferences.notices.getSnapshot()).toMatchObject({ kind: 'saved' })

    host.publish({ writable: false })
    await preferences.reset()
    expect(host.unset).toHaveBeenCalledOnce()
    preferences.dispose()
  })

  it('follows scope status, releases its subscription, and ignores late writes after disposal', async () => {
    const host = stubConfigForm<ConversationSettings>()
    const preferences = new ComposerToolPreferences(host.scope)
    expect(host.listenerCount()).toBe(1)
    host.publish({ status: 'unavailable', writable: true })
    expect(preferences.snapshot.getSnapshot()).toMatchObject({ status: 'unavailable', writable: true })
    await preferences.reset()
    expect(host.unset).not.toHaveBeenCalled()
    host.publish({ status: 'ready', value: { pinnedToolIds: [], busyEnter: 'queue' }, writable: true })

    const pending = Promise.withResolvers<boolean>()
    host.set.mockReturnValue(pending.promise)
    const save = preferences.setPinned('tool', true)
    preferences.dispose()
    expect(host.listenerCount()).toBe(0)
    pending.resolve(true)
    await save
    await preferences.setPinned('other', true)
    expect(host.set).toHaveBeenCalledOnce()
    expect(preferences.notices.getSnapshot()).toBeNull()
  })
})
