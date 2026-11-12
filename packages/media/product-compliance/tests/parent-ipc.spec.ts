/** Share drain notifies the parent once, and only on the IPC channel. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { notifyParentShareDraining } from '../src/parent-ipc.ts'
import { bootCompliance } from './fixtures/composition.ts'

const installedSend = Object.getOwnPropertyDescriptor(process, 'send')

afterEach(() => {
  vi.unstubAllEnvs()
  if (installedSend === undefined) Reflect.deleteProperty(process, 'send')
  else Object.defineProperty(process, 'send', installedSend)
})

describe('parent share-drain notice', () => {
  it.each([undefined, '', 'true', '0'] as const)('sends nothing when the switch is %s', (value) => {
    const send = vi.fn(() => true)
    Object.defineProperty(process, 'send', { configurable: true, writable: true, value: send })
    if (value !== undefined) vi.stubEnv('DSH_PARENT_IPC_SHUTDOWN', value)
    notifyParentShareDraining()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing when the process has no IPC channel', () => {
    vi.stubEnv('DSH_PARENT_IPC_SHUTDOWN', '1')
    Reflect.deleteProperty(process, 'send')
    expect(() => { notifyParentShareDraining() }).not.toThrow()
  })

  it('sends one draining notice and ignores a closed channel', () => {
    vi.stubEnv('DSH_PARENT_IPC_SHUTDOWN', '1')
    const send = vi.fn((_message: unknown, callback: (error: Error | null) => void) => {
      callback(new Error('channel closed'))
      return false
    })
    Object.defineProperty(process, 'send', { configurable: true, writable: true, value: send })
    expect(() => { notifyParentShareDraining() }).not.toThrow()
    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0]?.[0]).toEqual({ type: 'dsh-draining' })
  })

  it('swallows a synchronous send failure', () => {
    vi.stubEnv('DSH_PARENT_IPC_SHUTDOWN', '1')
    const send = vi.fn(() => { throw new Error('channel closed') })
    Object.defineProperty(process, 'send', { configurable: true, writable: true, value: send })
    expect(() => { notifyParentShareDraining() }).not.toThrow()
    expect(send).toHaveBeenCalledOnce()
  })

  it('notifies the parent on the first drain and not again', async () => {
    vi.stubEnv('DSH_PARENT_IPC_SHUTDOWN', '1')
    const send = vi.fn((_message: unknown, callback: (error: Error | null) => void) => {
      callback(null)
      return true
    })
    Object.defineProperty(process, 'send', { configurable: true, writable: true, value: send })
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-parent-ipc-'))
    try {
      const ctx = await bootCompliance(root)
      try {
        process.emit('SIGTERM')
        process.emit('SIGINT')
        await ctx.parallel('app-boot/before-shutdown')
        expect(send).toHaveBeenCalledOnce()
        expect(send.mock.calls[0]?.[0]).toEqual({ type: 'dsh-draining' })
      } finally {
        await ctx.fiber.dispose()
      }
      expect(send).toHaveBeenCalledOnce()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
