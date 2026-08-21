/** Invariant companion registration for the ui-image2 client plugin. */
import { describe, expect, it, vi } from 'vitest'
// Export discipline: packages/client/AGENTS.md.
import * as Invariant from '../src/invariant.ts'

describe('client-ui-image2 invariant companion', () => {
  it('registers the package-owned invariant installer', async () => {
    const register = vi.fn(() => () => undefined)
    const dispose = await Invariant.apply({ invariants: { register } } as never)
    expect(Invariant.name).toBe('client-ui-image2-invariant')
    expect(Invariant.inject).toEqual(['invariants'])
    expect(register).toHaveBeenCalledWith('@deepseek-ai/dsh-client-ui-image2', expect.any(Function))
    const installerCall = register.mock.calls[0] as unknown as [string, () => void] | undefined
    const installer = installerCall?.[1]
    if (installer === undefined) throw new Error('missing invariant installer')
    installer()
    expect(typeof dispose).toBe('function')
  })
})
