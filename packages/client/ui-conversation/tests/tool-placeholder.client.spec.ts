import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ComposerToolPlaceholderRegistry } from '../src/client/composer/tool-placeholder.ts'

describe('ComposerToolPlaceholderRegistry', () => {
  it('publishes, notifies, and forgets per session', () => {
    const registry = new ComposerToolPlaceholderRegistry()
    const a = 'a' as SessionId
    const b = 'b' as SessionId
    const storeA = registry.storeFor(a)
    const storeB = registry.storeFor(b)
    expect(storeA.getSnapshot()).toBeNull()
    const onA = vi.fn()
    storeA.subscribe(onA)
    registry.set(a, '描述下一张图…')
    expect(storeA.getSnapshot()).toBe('描述下一张图…')
    expect(onA).toHaveBeenCalled()
    registry.set(a, '描述下一张图…')
    expect(onA).toHaveBeenCalledTimes(1)
    expect(storeB.getSnapshot()).toBeNull()
    registry.set(a, null)
    expect(storeA.getSnapshot()).toBeNull()
    registry.forget(a)
    expect(registry.storeFor(a).getSnapshot()).toBeNull()
  })
})
