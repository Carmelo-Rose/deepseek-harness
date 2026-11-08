/** Parent IPC stop: exact message, one-shot, disconnect, and the disabled switch. */
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  installParentIpcShutdown,
  rejectParentGracefulStop,
  type ParentIpcHost,
  type ParentIpcIgnoreReason,
} from '../src/parent-ipc-shutdown.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

function channel(env: NodeJS.ProcessEnv, send: unknown): { host: ParentIpcHost; events: EventEmitter } {
  const events = new EventEmitter()
  const host: ParentIpcHost = {
    env,
    send,
    on(event, listener) { events.on(event, listener) },
    off(event, listener) { events.off(event, listener) },
  }
  return { host, events }
}

describe('parent IPC shutdown', () => {
  it.each([
    [null, 'not-object'],
    [undefined, 'not-object'],
    ['dsh-graceful-stop', 'not-object'],
    [1, 'not-object'],
    [['dsh-graceful-stop'], 'not-object'],
    [{}, 'unexpected-fields'],
    [{ type: 'dsh-graceful-stop', id: 'extra' }, 'unexpected-fields'],
    [{ kind: 'dsh-graceful-stop' }, 'unexpected-fields'],
    [{ type: 'tenant-stop' }, 'unknown-type'],
    [{ type: 1 }, 'unknown-type'],
  ] as const)('rejects %j as %s', (message, reason) => {
    expect(rejectParentGracefulStop(message)).toBe(reason)
  })

  it('accepts only the exact graceful-stop message', () => {
    expect(rejectParentGracefulStop({ type: 'dsh-graceful-stop' })).toBeUndefined()
  })

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['true', 'true'],
    ['zero', '0'],
  ] as const)('does not listen when the switch is %s', (_label, value) => {
    const env: NodeJS.ProcessEnv = {}
    if (value !== undefined) env.DSH_PARENT_IPC_SHUTDOWN = value
    const { host, events } = channel(env, () => true)
    const stop = vi.fn()
    const release = installParentIpcShutdown(stop, host)
    events.emit('message', { type: 'dsh-graceful-stop' })
    events.emit('disconnect')
    release()
    expect(stop).not.toHaveBeenCalled()
    expect(events.listenerCount('message')).toBe(0)
  })

  it('does not listen when the process has no IPC channel', () => {
    const { host, events } = channel({ DSH_PARENT_IPC_SHUTDOWN: '1' }, undefined)
    const stop = vi.fn()
    installParentIpcShutdown(stop, host)
    events.emit('message', { type: 'dsh-graceful-stop' })
    events.emit('disconnect')
    expect(stop).not.toHaveBeenCalled()
    expect(events.listenerCount('message')).toBe(0)
  })

  it('starts shutdown once for the first message and ignores a repeat', () => {
    const { host, events } = channel({ DSH_PARENT_IPC_SHUTDOWN: '1' }, () => true)
    const stop = vi.fn()
    const ignored: ParentIpcIgnoreReason[] = []
    installParentIpcShutdown(stop, host, (reason) => { ignored.push(reason) })
    events.emit('message', { type: 'dsh-graceful-stop' })
    events.emit('message', { type: 'dsh-graceful-stop' })
    events.emit('disconnect')
    expect(stop).toHaveBeenCalledOnce()
    expect(ignored).toEqual([])
  })

  it('treats parent disconnect as the one graceful stop', () => {
    const { host, events } = channel({ DSH_PARENT_IPC_SHUTDOWN: '1' }, () => true)
    const stop = vi.fn()
    installParentIpcShutdown(stop, host, () => { throw new Error('unused') })
    events.emit('disconnect')
    events.emit('message', { type: 'dsh-graceful-stop' })
    events.emit('disconnect')
    expect(stop).toHaveBeenCalledOnce()
  })

  it('logs an invalid message without stopping or throwing', () => {
    const { host, events } = channel({ DSH_PARENT_IPC_SHUTDOWN: '1' }, () => true)
    const stop = vi.fn()
    const ignored: ParentIpcIgnoreReason[] = []
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const release = installParentIpcShutdown(stop, host, (reason) => { ignored.push(reason) })
    const payload = { type: 'tenant-stop', token: 'share-token-value' }
    expect(() => { events.emit('message', payload) }).not.toThrow()
    expect(stop).not.toHaveBeenCalled()
    expect(ignored).toEqual(['unexpected-fields'])
    expect(stderr).not.toHaveBeenCalled()

    release()
    const reported = installParentIpcShutdown(stop, host)
    expect(() => { events.emit('message', payload) }).not.toThrow()
    expect(stderr).toHaveBeenCalledOnce()
    const line = String(stderr.mock.calls[0]?.[0])
    expect(line).toContain('ignored parent IPC message (unexpected-fields)')
    expect(line).not.toContain('share-token-value')
    expect(stop).not.toHaveBeenCalled()
    reported()
  })

  it('keeps an ignored message ignored when the report itself throws', () => {
    const { host, events } = channel({ DSH_PARENT_IPC_SHUTDOWN: '1' }, () => true)
    const stop = vi.fn()
    installParentIpcShutdown(stop, host, () => { throw new Error('stderr unavailable') })
    expect(() => { events.emit('message', null) }).not.toThrow()
    expect(stop).not.toHaveBeenCalled()
    events.emit('message', { type: 'dsh-graceful-stop' })
    expect(stop).toHaveBeenCalledOnce()
  })

  it('stops delivering after the listener is removed', () => {
    const { host, events } = channel({ DSH_PARENT_IPC_SHUTDOWN: '1' }, () => true)
    const stop = vi.fn()
    const release = installParentIpcShutdown(stop, host)
    release()
    events.emit('message', { type: 'dsh-graceful-stop' })
    events.emit('disconnect')
    expect(stop).not.toHaveBeenCalled()
    expect(events.listenerCount('message')).toBe(0)
    expect(events.listenerCount('disconnect')).toBe(0)
  })
})
