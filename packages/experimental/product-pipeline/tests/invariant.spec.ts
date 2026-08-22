import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import * as ProductPipelineInvariant from '../src/invariant.ts'

describe('product-pipeline invariant companion', () => {
  it('registers its explained empty runtime invariant', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry)
    const fiber = await ctx.plugin(ProductPipelineInvariant)

    expect(ProductPipelineInvariant.name).toBe('product-pipeline-invariant')
    expect(ProductPipelineInvariant.inject).toEqual(['invariants'])
    expect(() => {
      ctx.invariants.register('@deepseek-ai/dsh-experimental-product-pipeline', () => {})
    }).toThrow(/already registered/u)
    await fiber.dispose()
    await ctx.fiber.dispose()
  })
})
