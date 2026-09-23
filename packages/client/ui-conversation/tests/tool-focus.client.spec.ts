import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ComposerToolFocusRegistry } from '../src/client/composer/tool-focus.ts'

describe('ComposerToolFocusRegistry', () => {
  it('keeps focus and model-seat visibility in per-session stores', () => {
    const registry = new ComposerToolFocusRegistry()
    const a = 'a' as SessionId
    const b = 'b' as SessionId
    const focusA = registry.storeFor(a)
    const hiddenA = registry.modelSeatHiddenFor(a)
    const onFocusA = vi.fn()
    focusA.subscribe(onFocusA)

    expect(focusA.getSnapshot()).toBeNull()
    expect(hiddenA.getSnapshot()).toBe(false)
    registry.set(a, 'image2', { hidesModelSeat: true })
    expect(focusA.getSnapshot()).toBe('image2')
    expect(hiddenA.getSnapshot()).toBe(true)
    expect(registry.storeFor(b).getSnapshot()).toBeNull()

    registry.set(a, 'image2', { hidesModelSeat: false })
    expect(hiddenA.getSnapshot()).toBe(false)
    expect(onFocusA).toHaveBeenCalledTimes(1)
    registry.forget(a)
    expect(registry.storeFor(a).getSnapshot()).toBeNull()
    expect(registry.modelSeatHiddenFor(a).getSnapshot()).toBe(false)
  })
})
