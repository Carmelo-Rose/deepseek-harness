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
    expect(typeof dispose).toBe('function')
  })
})
