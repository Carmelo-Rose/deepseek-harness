import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  ComposerAttachmentPresentationRegistry,
  DEFAULT_ATTACHMENT_PRESENTATION,
} from '../src/client/input/attachment-presentation.ts'

const sessionId = 's1' as SessionId

describe('ComposerAttachmentPresentationRegistry', () => {
  it('reuses one store, skips equal writes, and forgets the session', () => {
    const registry = new ComposerAttachmentPresentationRegistry()
    const store = registry.storeFor(sessionId)
    expect(store.getSnapshot()).toEqual(DEFAULT_ATTACHMENT_PRESENTATION)
    expect(registry.storeFor(sessionId)).toBe(store)
    registry.set(sessionId, { kind: 'rail' })
    expect(store.getSnapshot()).toEqual(DEFAULT_ATTACHMENT_PRESENTATION)
    registry.set(sessionId, { kind: 'structured' })
    expect(store.getSnapshot()).toEqual({ kind: 'structured' })
    registry.set(sessionId, { kind: 'rail', maxImages: 6 })
    expect(store.getSnapshot()).toEqual({ kind: 'rail', maxImages: 6 })
    registry.set(sessionId, { kind: 'leading' })
    expect(store.getSnapshot()).toEqual({ kind: 'leading' })
    registry.forget(sessionId)
    expect(registry.storeFor(sessionId).getSnapshot()).toEqual(DEFAULT_ATTACHMENT_PRESENTATION)
  })
})
