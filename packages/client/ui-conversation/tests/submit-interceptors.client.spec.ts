import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ComposerSubmitInterceptorRegistry } from '../src/client/input/submit-interceptors.ts'

const sessionId = 's1' as SessionId
const request = {
  sessionId,
  text: 'hi',
  draftText: 'hi',
  references: [],
  attachmentIds: [],
  mode: 'queue' as const,
  signal: new AbortController().signal,
}

describe('ComposerSubmitInterceptorRegistry', () => {
  it('does not invoke an interceptor disposed while an earlier handler is pending', async () => {
    const registry = new ComposerSubmitInterceptorRegistry()
    const pending = Promise.withResolvers<null>()
    const older = vi.fn(async () => ({ kind: 'success' as const }))
    const dispose = registry.register(sessionId, older)
    registry.register(sessionId, () => pending.promise)
    const dispatched = registry.dispatch(request)
    dispose()
    pending.resolve(null)
    await expect(dispatched).resolves.toBeNull()
    expect(older).not.toHaveBeenCalled()
  })

  it('lets the newest interceptor claim Send and skips the agent path', async () => {
    const registry = new ComposerSubmitInterceptorRegistry()
    const older = vi.fn(async () => ({ kind: 'success' as const }))
    const newer = vi.fn(async () => ({ kind: 'error' as const, text: 'claimed' }))
    registry.register(sessionId, older)
    registry.register(sessionId, newer)
    await expect(registry.dispatch(request)).resolves.toEqual({ kind: 'error', text: 'claimed' })
    expect(newer).toHaveBeenCalled()
    expect(older).not.toHaveBeenCalled()
  })

  it('falls through when every interceptor returns null', async () => {
    const registry = new ComposerSubmitInterceptorRegistry()
    registry.register(sessionId, async () => null)
    await expect(registry.dispatch(request)).resolves.toBeNull()
  })

  it('drops a disposed interceptor and ignores a second dispose after the session is empty', async () => {
    const registry = new ComposerSubmitInterceptorRegistry()
    const first = vi.fn(async () => ({ kind: 'success' as const }))
    const second = vi.fn(async () => null)
    const disposeFirst = registry.register(sessionId, first)
    const disposeSecond = registry.register(sessionId, second)
    disposeSecond()
    await expect(registry.dispatch(request)).resolves.toEqual({ kind: 'success' })
    expect(second).not.toHaveBeenCalled()
    disposeFirst()
    await expect(registry.dispatch(request)).resolves.toBeNull()
    disposeFirst()
    const other = 's2' as SessionId
    await expect(registry.dispatch({ ...request, sessionId: other })).resolves.toBeNull()
  })
})
