/**
 * Run main branch only for one product folder and print MainRecord JSON.
 * Usage from repo root:
 *   node --import tsx/esm packages/experimental/product-pipeline/scripts/run-main-only.ts 123
 *   node --import tsx/esm packages/experimental/product-pipeline/scripts/run-main-only.ts 123 hat-62604171-v1 329A0033 329A0047
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import ProductPipeline from '../src/index.ts'
import { readAnglePrototypePluginConfigFromEnv } from '../src/angle-reference.ts'
import { readAngleVisionPluginConfigFromEnv } from '../src/vision-angle.ts'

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

function loadEnv(envPath: string): void {
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const index = trimmed.indexOf('=')
    if (index < 0) continue
    const key = trimmed.slice(0, index).trim()
    if (process.env[key] === undefined) process.env[key] = trimmed.slice(index + 1).trim()
  }
}

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

const relativePath = process.argv[2]
if (relativePath === undefined || relativePath.length === 0) {
  console.error('usage: run-main-only.ts <relativePath>')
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

class SessionRegistryStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'sessions')
  }

  get(): undefined {
    return undefined
  }
}

const onlyMain = process.argv.slice(4).filter(stem => stem.length > 0)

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
  paidSlotsEnabled: false,
  ...readAngleVisionPluginConfigFromEnv(),
  ...readAnglePrototypePluginConfigFromEnv(),
  timeoutMs: 3_600_000,
})

const pipeline = ctx.get('productPipeline') as ProductPipeline
const started = Date.now()
try {
  const result = await pipeline.run({
    relativePath,
    workflowId: process.argv[3] ?? 'hat-62604171-v1',
    retryMain: true,
    ...(onlyMain.length > 0 ? { onlyMain } : {}),
  })
  console.log(JSON.stringify({
    kind: 'product-pipeline.main-only-result',
    wallMs: Date.now() - started,
    publishedRoot: result.publishedRoot,
    warnings: result.warnings,
    failedMain: result.failedMain,
    mains: result.mains,
  }, null, 2))
  if (result.failedMain.length > 0) process.exitCode = 1
} catch (error: unknown) {
  console.error(JSON.stringify({
    kind: 'product-pipeline.main-only-failed',
    wallMs: Date.now() - started,
    error: error instanceof Error ? error.message : String(error),
  }))
  process.exitCode = 1
} finally {
  await fiber.dispose()
}
