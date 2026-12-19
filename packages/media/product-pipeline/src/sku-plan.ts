/** Persist visual SKU decisions for one frozen original batch. @module @deepseek-ai/dsh-product-pipeline/sku-plan */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { ProductPipelineStateFailure } from './job-state-error.ts'
import type { SourceImage } from './prepare.ts'
import { assertSkuVariantPlanSources, classifySkuVariants, skuVariantPlanSchema } from './sku-variants.ts'
import type { SkuVariantClassifierOptions, SkuVariantPlan } from './sku-variants.ts'

/** Lazily resolved classifier dependencies; completed decisions require no credential access. */
export type SkuVariantResolver = () => Promise<Omit<SkuVariantClassifierOptions, 'sources' | 'signal'>>

const savedPlanSchema = z.object({
  sources: z.array(z.object({ name: z.string(), hash: z.string().regex(/^[a-f0-9]{64}$/u) }).strict()).min(1),
  plan: skuVariantPlanSchema,
}).strict()

/**
 * Restore or classify the complete original set before any SKU generation.
 * A changed source batch or unreadable saved decision stops publication.
 * @param sources - original article frames, including frames whose preparation failed.
 * @param stagingRoot - persistent job-owned staging directory.
 * @param resolve - classifier dependencies, needed only for the first decision.
 * @param signal - owning job cancellation and deadline.
 * @returns the validated, durable SKU variant plan.
 */
export async function resolveSkuVariantPlan(
  sources: readonly SourceImage[], stagingRoot: string, resolve: SkuVariantResolver | undefined, signal: AbortSignal,
): Promise<SkuVariantPlan> {
  signal.throwIfAborted()
  const file = path.join(stagingRoot, '.sku-variants.json')
  let saved: string | undefined
  try {
    saved = await readFile(file, 'utf8')
  } catch (error: unknown) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw new ProductPipelineStateFailure('SKU variant plan read', error)
    }
  }
  if (saved !== undefined) {
    const value: unknown = JSON.parse(saved)
    const state = savedPlanSchema.parse(value)
    if (state.sources.length !== sources.length || state.sources.some(previous =>
      !sources.some(source => source.name === previous.name && source.hash === previous.hash))) {
      throw /* plain-error: resolveSkuVariantPlan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: SKU originals changed since classification; start a new job for changed sources')
    }
    assertSkuVariantPlanSources(state.plan, sources)
    return state.plan
  }
  if (resolve === undefined) throw /* plain-error: resolveSkuVariantPlan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: SKU variant recognition is unavailable; configure source vision before generating SKU')
  const options = await resolve()
  const plan = await classifySkuVariants({ ...options, sources, signal })
  signal.throwIfAborted()
  try {
    await writeFileAtomic(file, JSON.stringify({ sources: sources.map(({ name, hash }) => ({ name, hash })), plan }) + '\n', { mode: 0o644 })
  } catch (error: unknown) {
    throw new ProductPipelineStateFailure('SKU variant plan write', error)
  }
  return plan
}
