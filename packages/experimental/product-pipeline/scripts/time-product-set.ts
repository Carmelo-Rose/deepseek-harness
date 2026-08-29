/**
 * One-shot product-set timing run against real Comfy/Toolbox.
 * Usage from repo root (env already loaded):
 *   node --import tsx packages/experimental/product-pipeline/scripts/time-product-set.ts 123
 */
import { Context, Service } from '@deepseek-ai/cordis'
import ProductPipeline from '../src/index.ts'
import {
  setPipelineTimingSink,
  type PipelineTimingEvent,
} from '../src/timing.ts'

class AttachmentStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'attachments')
  }
}

class ImageGenerationStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'imageGeneration')
  }
}

class SessionRegistryStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'sessions')
  }

  get(): undefined {
    return undefined
  }
}

const relativePath = process.argv[2]
if (relativePath === undefined || relativePath.length === 0) {
  console.error('usage: time-product-set.ts <relativePath>')
  process.exit(2)
}

const sourceRoot = process.env.PRODUCT_SOURCE_ROOT
const detailRoot = process.env.PRODUCT_DETAIL_ROOT
const comfyUrl = process.env.COMFYUI_URL
const gatewayUrl = process.env.TOOLBOX_GATEWAY_URL
if (sourceRoot === undefined || detailRoot === undefined || comfyUrl === undefined || gatewayUrl === undefined) {
  console.error('missing PRODUCT_SOURCE_ROOT / PRODUCT_DETAIL_ROOT / COMFYUI_URL / TOOLBOX_GATEWAY_URL')
  process.exit(2)
}

const events: PipelineTimingEvent[] = []
setPipelineTimingSink((event) => {
  events.push(event)
  console.info(JSON.stringify(event))
})

const ctx = new Context()
await ctx.plugin(AttachmentStub)
await ctx.plugin(ImageGenerationStub)
await ctx.plugin(SessionRegistryStub)
const fiber = await ctx.plugin(ProductPipeline, {
  sourceRoot,
  detailRoot,
  comfyUrl,
  gatewayUrl,
  gatewayTokenEnv: 'TOOLBOX_TOKEN',
  paidSlotsEnabled: process.env.PRODUCT_PAID_SLOTS_ENABLED !== 'false',
  timeoutMs: 3_600_000,
})

const pipeline = ctx.get('productPipeline') as ProductPipeline
const started = Date.now()
console.info(JSON.stringify({
  kind: 'product-pipeline.timing-run',
  relativePath,
  paidSlotsEnabled: process.env.PRODUCT_PAID_SLOTS_ENABLED !== 'false',
  at: new Date().toISOString(),
}))
try {
  const result = await pipeline.run({
    relativePath,
    workflowId: process.argv[3] ?? 'hat-62604171-v1',
  })
  console.info(JSON.stringify({
    kind: 'product-pipeline.timing-summary',
    wallMs: Date.now() - started,
    mains: result.mains.length,
    failedMain: result.failedMain.length,
    skus: result.skus.length,
    slots: result.slots.length,
    failedSlots: result.failedSlots.length,
    warnings: result.warnings,
    publishedRoot: result.publishedRoot,
    stages: Object.fromEntries(
      [...new Set(events.map(event => event.stage))].map((stage) => {
        const rows = events.filter(event => event.stage === stage)
        return [stage, {
          count: rows.length,
          ok: rows.filter(event => event.ok).length,
          msTotal: rows.reduce((sum, event) => sum + event.ms, 0),
          msMax: Math.max(...rows.map(event => event.ms)),
        }]
      }),
    ),
  }))
} catch (error: unknown) {
  console.error(JSON.stringify({
    kind: 'product-pipeline.timing-failed',
    wallMs: Date.now() - started,
    error: error instanceof Error ? error.message : String(error),
    stages: events.map(event => ({ stage: event.stage, ms: event.ms, ok: event.ok, stem: event.stem })),
  }))
  process.exitCode = 1
} finally {
  await fiber.dispose()
  setPipelineTimingSink(undefined)
}
