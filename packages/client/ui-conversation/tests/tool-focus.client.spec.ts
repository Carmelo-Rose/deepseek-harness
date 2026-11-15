import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ComposerToolFocusRegistry } from '../src/client/composer/tool-focus.ts'

describe('ComposerToolFocusRegistry', () => {
  it('requires the submit interceptor independently of model-seat visibility', () => {
    const registry = new ComposerToolFocusRegistry()
    const session = 'inventory-focus' as SessionId
    registry.set(session, 'inventory', { requiresSubmitInterceptor: true })
    expect(registry.modelSeatHiddenFor(session).getSnapshot()).toBe(false)
    expect(registry.submitInterceptorRequiredFor(session).getSnapshot()).toBe(true)
    registry.release('inventory')
    expect(registry.submitInterceptorRequiredFor(session).getSnapshot()).toBe(false)
  })
  it('releases only the withdrawn entry across sessions without changing captured selections', () => {
    const registry = new ComposerToolFocusRegistry()
    const a = 'a' as SessionId
    const b = 'b' as SessionId
    const c = 'c' as SessionId
    registry.set(a, 'image2', { hidesModelSeat: true })
    registry.set(b, 'image2', { hidesModelSeat: true })
    registry.set(c, 'video-to-prompt', { promptToolFeature: 'video_to_prompt' })
    const captured = { id: registry.storeFor(a).getSnapshot(), direct: registry.modelSeatHiddenFor(a).getSnapshot() }
    registry.set(b, 'generate-video', { hidesModelSeat: true })
    registry.release('image2')
    registry.release('image2')
    expect(registry.storeFor(a).getSnapshot()).toBeNull()
    expect(registry.modelSeatHiddenFor(a).getSnapshot()).toBe(false)
    expect(registry.storeFor(b).getSnapshot()).toBe('generate-video')
    expect(registry.modelSeatHiddenFor(b).getSnapshot()).toBe(true)
    expect(registry.storeFor(c).getSnapshot()).toBe('video-to-prompt')
    expect(registry.promptToolFeatureFor(c)).toBe('video_to_prompt')
    expect(captured).toEqual({ id: 'image2', direct: true })
  })

  it('captures one session feature and clears it when focus changes or ends', () => {
    const registry = new ComposerToolFocusRegistry()
    const a = 'a' as SessionId
    const b = 'b' as SessionId
    const observed = vi.fn(() => registry.promptToolFeatureFor(a))
    registry.storeFor(a).subscribe(observed)

    registry.set(a, 'image-to-prompt', { promptToolFeature: 'image_to_prompt' })
    registry.set(b, 'video-to-prompt', { promptToolFeature: 'video_to_prompt' })
    expect(observed).toHaveLastReturnedWith('image_to_prompt')
    expect(registry.promptToolFeatureFor(b)).toBe('video_to_prompt')
    registry.set(a, 'video-to-prompt', { promptToolFeature: 'video_to_prompt' })
    expect(observed).toHaveLastReturnedWith('video_to_prompt')
    registry.set(a, 'image2')
    expect(observed).toHaveLastReturnedWith(undefined)
    registry.set(a, 'image-to-prompt', { promptToolFeature: 'image_to_prompt' })
    registry.set(a, null, { promptToolFeature: 'image_to_prompt' })
    expect(registry.promptToolFeatureFor(a)).toBeUndefined()
    expect(registry.promptToolFeatureFor(b)).toBe('video_to_prompt')
    registry.forget(b)
    expect(registry.promptToolFeatureFor(b)).toBeUndefined()
  })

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

  it('applies registered mode defaults across peer switches and cleans up on dispose', () => {
    const registry = new ComposerToolFocusRegistry()
    const s = 'studio-session' as SessionId
    const disposeImage = registry.registerMode('image2', { hidesModelSeat: true, studioLayout: true })
    const disposeVideo = registry.registerMode('generate-video', { hidesModelSeat: true, studioLayout: true })

    registry.set(s, 'image2')
    expect(registry.modelSeatHiddenFor(s).getSnapshot()).toBe(true)
    expect(registry.studioLayoutFor(s).getSnapshot()).toBe(true)

    registry.set(s, 'generate-video')
    expect(registry.storeFor(s).getSnapshot()).toBe('generate-video')
    expect(registry.studioLayoutFor(s).getSnapshot()).toBe(true)

    registry.set(s, null)
    expect(registry.studioLayoutFor(s).getSnapshot()).toBe(false)

    disposeImage()
    registry.set(s, 'image2')
    expect(registry.studioLayoutFor(s).getSnapshot()).toBe(false)

    disposeVideo()
    registry.forget(s)
    expect(registry.studioLayoutFor(s).getSnapshot()).toBe(false)
  })
})
