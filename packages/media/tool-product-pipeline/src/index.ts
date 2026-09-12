/**
 * Model-facing `product_set` tool: starts one product-folder pipeline run through
 * `ctx.productPipeline` as a background `ctx.jobs` task. Call when the user asks
 * to make a product set (for example `请制作商品套图：123`). Returns a job id
 * immediately; wait for the in-session job completion notice, then collect the
 * published root and failure summary with one `job_output` — do not poll.
 * @module @deepseek-ai/dsh-tool-product-pipeline
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-jobs'
import type { ProductPipelineResult, ProductPipelineRange } from '@deepseek-ai/dsh-product-pipeline'
import { DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID } from '@deepseek-ai/dsh-product-pipeline'
import { defineTool, TOOL_ABORTED } from '@deepseek-ai/dsh-tools'
import { HarnessError } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap {
    'product-set': 'product-set'
  }
}

/** Cordis plugin name. */
export const name = 'tool-product-pipeline'
/** Services this plugin requires before it can register the tool. */
export const inject = ['tools', 'productPipeline']

/** Plugin config for the `product_set` tool. */
export interface Config {}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({})

/** Arguments accepted by `product_set`. */
export interface ProductSetArgs {
  /** Requested deliverables; omitted preserves legacy behavior. */
  range?: ProductPipelineRange
  /** Product folder path relative to the configured `sourceRoot`. */
  relativePath: string
  /** Template bundle id; defaults to the built-in hat template. */
  workflowId?: string
  /** Optional main-image source stems to rerun. */
  onlyMain?: string[]
  /** Rerun every main when true. */
  retryMain?: boolean
  /** Optional page ids to retry; legacy templates accept paid pages only. */
  onlySlots?: string[]
}

/** Canonical background acknowledgement. */
export interface ProductSetBackgroundValue {
  readonly kind: 'background'
  readonly jobId: string
}

/**
 * Render a completed pipeline result for `job_output` and completion notices.
 * @param result - settled product-pipeline run.
 * @returns UTF-8 text consumed by the jobs controller.
 */
export function renderProductSetJobOutput(result: ProductPipelineResult): string {
  const lines = [
    `product-set finished for ${result.relativePath} (template ${result.workflowId})`,
    result.publishedRoot === undefined
      ? 'publishedRoot: (none)'
      : `publishedRoot: ${result.publishedRoot}`,
    `mains: ${String(result.mains.length)} ok / ${String(result.failedMain.length)} failed`,
    `skus: ${String(result.skus.length)}`,
    `slots: ${String(result.slots.length)} ok / ${String(result.failedSlots.length)} failed`,
  ]
  if (result.range !== undefined) lines.push(`range: ${result.range}`)
  if (result.recoveryRoot !== undefined) lines.push(`images pending; successful pages retained at: ${result.recoveryRoot}`)
  if (result.failedBranches.length > 0) {
    lines.push(`failedBranches: ${result.failedBranches.map(branch => `${branch.branch}=${branch.reason}`).join('; ')}`)
  }
  if (result.failedMain.length > 0) {
    lines.push(`failedMain: ${result.failedMain.map(frame => frame.stem).join(', ')}`)
  }
  if (result.failedSlots.length > 0) {
    lines.push(`failedSlots: ${result.failedSlots.map(slot => `${slot.slot}=${slot.reason}`).join('; ')}`)
  }
  if (result.warnings.length > 0) {
    lines.push(`warnings: ${result.warnings.join(' | ')}`)
  }
  for (const main of result.mains) {
    lines.push([
      `main ${main.fileName}`,
      `actualVersion=${main.actualVersion}`,
      main.presetId === undefined ? undefined : `presetId=${main.presetId}`,
      main.angleSlot === undefined ? undefined : `angleSlot=${String(main.angleSlot)}`,
      main.angleSource === undefined ? undefined : `angleSource=${main.angleSource}`,
      main.detectedAngleLabel === undefined ? undefined : `detectedAngleLabel=${main.detectedAngleLabel}`,
      main.fallbackReason === undefined ? undefined : `fallbackReason=${main.fallbackReason}`,
    ].filter(part => part !== undefined).join(' '))
  }
  return lines.join('\n')
}

/**
 * Register `product_set` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry and product-pipeline kernel.
 * @param _config - plugin configuration; schemastery has already applied every default.
 */
export function apply(ctx: Context, _config: Config): void {
  ctx.tools.register(defineTool({
    name: 'product_set',
    description:
      'Start one product-set image pipeline for a relative product folder under the Host '
      + 'source root (原图 → 主图/SKU/images). Call when the user asks to make a product set, '
      + 'including prompts like `请制作商品套图：<relativePath>`. Returns a background job id '
      + 'immediately — acknowledge that start and stop; a multi-frame run can take many minutes. '
      + 'You are notified in-session when the job finishes; then call job_output once to read '
      + 'the published root and failure summary. Do not busy-poll job_output, do not sleep on '
      + 'the job, and do not set wait:true (the default wait is far shorter than a product-set).',
    parameters: {
      range: {
        type: 'string',
        enum: ['main-sku', 'images', 'all'],
        description: 'Generate main images and SKU only, images details only, or all three. Honor the user selection. Images requires workflowId; use the exact template id from the user request.',
      },
      relativePath: {
        type: 'string',
        required: true,
        description: 'Product folder path relative to PRODUCT_SOURCE_ROOT / sourceRoot (for example `123` or `brand/123`).',
      },
      workflowId: {
        type: 'string',
        description: `Template bundle id under templatesDir. Defaults to ${DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID}.`,
      },
      onlyMain: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional main-image source stems to rerun; file names only.',
      },
      retryMain: {
        type: 'boolean',
        description: 'When true, rerun every eligible main image.',
      },
      onlySlots: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional page ids to retry from the selected template; legacy templates accept only 01 and 03–08.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', required: true, enum: ['background'] },
          jobId: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `started background product-set job ${value.jobId}; `
          + 'wait for the in-session completion notice, then call job_output once',
      }],
    },
    presentCall: args => ({
      card: 'generic',
      title: '商品套图',
      kind: 'other',
      rawInput: args.relativePath,
    }),
    presentResult: (_args, result) => ({
      card: 'generic',
      title: '商品套图',
      content: result.content,
    }),
    execute(args: ProductSetArgs, exec) {
      const relativePath = typeof args.relativePath === 'string' ? args.relativePath.trim() : ''
      if (relativePath === '') {
        throw new Error('product_set: relativePath must be a non-empty string')
      }
      const workflowId = typeof args.workflowId === 'string' && args.workflowId.trim() !== ''
        ? args.workflowId.trim()
        : DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID
      const jobs = ctx.get('jobs')
      if (jobs === undefined) {
        throw new Error('background jobs unavailable: load @deepseek-ai/dsh-jobs and @deepseek-ai/dsh-tool-jobs')
      }
      if (exec.signal.aborted) {
        const error = new HarnessError('tool call aborted', TOOL_ABORTED)
        error.name = 'AbortError'
        throw error
      }
      const controller = new AbortController()
      const id = jobs.start({
        kind: 'product-set',
        label: `product-set ${relativePath}`,
        ...exec.agent ? { owner: exec.agent } : {},
        run: () => ({
          cancel: () => { controller.abort() },
          done: ctx.productPipeline.run({
            relativePath,
            workflowId,
            ...(args.range === undefined ? {} : { range: args.range }),
            signal: controller.signal,
            ...args.onlyMain === undefined ? {} : { onlyMain: args.onlyMain },
            ...args.retryMain === undefined ? {} : { retryMain: args.retryMain },
            ...args.onlySlots === undefined ? {} : { onlySlots: args.onlySlots },
          }).then(
            result => ({
              status: 'completed' as const,
              output: renderProductSetJobOutput(result),
              ...result.failedBranches.length > 0 || result.failedMain.length > 0 || result.failedSlots.length > 0
                ? { detail: 'partial-success' }
                : {},
            }),
            (error: unknown) => {
              if (controller.signal.aborted) {
                return { status: 'killed' as const, detail: 'cancelled', output: 'product-set cancelled' }
              }
              const failure = error instanceof Error ? error : new Error(String(error))
              return { status: 'failed' as const, detail: failure.message, output: failure.message }
            },
          ),
        }),
      })
      return Promise.resolve({ kind: 'background' as const, jobId: id } satisfies ProductSetBackgroundValue)
    },
  }))
}
