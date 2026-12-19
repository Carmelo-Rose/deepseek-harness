/**
 * Model-facing `product_set` tool: starts one product-folder pipeline run through
 * `ctx.productPipeline` as a background `ctx.jobs` task. Call when the user asks
 * to make a product set (for example `请制作商品套图：123`). Returns a job id
 * immediately; a succeeded path-delivery run is delivered by the result card
 * without a completion notice, other outcomes notify in-session — collect them
 * with one `job_output`, do not poll.
 * @module @deepseek-ai/dsh-tool-product-pipeline
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-jobs'
import type { ProductPipelineRange } from '@deepseek-ai/dsh-product-pipeline'
import type { ProductParameters, ProductColors } from '@deepseek-ai/dsh-product-pipeline/types'
import { DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID } from '@deepseek-ai/dsh-product-pipeline'
import { backgroundJobToolOutputSchema, defineTool, TOOL_ABORTED } from '@deepseek-ai/dsh-tools'
import { HarnessError } from '@deepseek-ai/dsh-llm'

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
  colors?: ProductColors
  sourceJobId?: string
  /** Exact operator-confirmed facts; never infer missing fields from photos or history. */
  parameters?: ProductParameters
  /** Requested deliverables; omitted preserves legacy behavior. */
  range?: ProductPipelineRange
  /** Explicit main renderer; omitted uses the deployment default. */
  mainBackend?: 'cloud' | 'comfyui'
  /** Product folder path relative to the configured `sourceRoot`. */
  relativePath: string
  /** Detail template and product prompt identity; main/SKU-only ranges do not load its bundle. */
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

export { renderProductSetJobOutput } from '@deepseek-ai/dsh-product-pipeline'

/**
 * Register `product_set` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry and product-pipeline kernel.
 * @param _config - plugin configuration; schemastery has already applied every default.
 */
export function apply(ctx: Context, _config: Config): void {
  // Upload Hosts publish onto their own disk, so the operator gets a ZIP link
  // instead of a directory they could never open.
  const downloads = ctx.productPipeline.delivery === 'download'
  const deliveryRule = downloads
    ? 'When it carries a 成品下载 line, copy that line verbatim into your reply, as the last '
      + 'thing you say: it is the only way the operator receives the files, so never rewrite the '
      + 'link, and never replace it with prose. '
    : 'On success with a published directory, reply only with the verbatim path fenced block: '
      + 'no 成品目录 heading, completion sentence, or counts. For partial, failed, or cancelled '
      + 'results, report required failures and warnings before the delivery block. Never rewrite, '
      + 'shorten, translate, or reformat the path, or invent an unpublished path. '
  ctx.tools.register(defineTool({
    name: 'product_set',
    description:
      'Start one product-set image pipeline for a relative product folder under the Host '
      + 'source root (原图 → 主图/SKU/images). Call when the user asks to make a product set, '
      + 'including prompts like `请制作商品套图：<relativePath>`. Returns a background job id '
      + 'immediately. Reply to the user in one short sentence (for example 「开始做了，完成后结果卡会显示成品路径」) '
      + 'and stop; a run can take many minutes. If admission reports an existing job id with an unknown outcome, query that id and never submit a duplicate automatically. Failed detail pages retry up to three times inside '
      + 'the job; do not start another product_set for the same failure unless the user asks. '
      + (downloads
        ? 'You are notified in-session when the job finishes; then call job_output once and relay '
          + 'the result truthfully. '
        : 'A succeeded run with a published directory delivers its path on the result card and sends '
          + 'no completion notice; never promise a follow-up message. Partial, failed, or cancelled runs '
          + 'are notified in-session; then call job_output once and relay the result truthfully. ')
      + 'A partial-success or failed result is never a completed set. '
      + 'Preserve its success/total counts, every failed source, recorded attempt count, and safe retry instructions. '
      + 'Only say the set is complete when every selected branch and image succeeded. '
      + deliveryRule
      + 'Do not mention .dsh-images, '
      + 'recovery folders, slot ids, hashes, templates internals, or logs. Do not busy-poll '
      + 'job_output, do not sleep on the job, and do not set wait:true (the default wait is far '
      + 'shorter than a product-set).',
    parameters: {
      colors: {
        type: 'object', additionalProperties: false,
        description: 'Copy the operator supplied colors object exactly, including every identifier. Never invent colors or translate source names. Omit for automatic selection.',
        properties: {
          version: { type: 'string', required: true },
          primary: { type: 'string' },
          overrides: { type: 'array', required: true, items: {
            type: 'object', additionalProperties: false,
            properties: { target: { type: 'string', required: true }, color: { type: 'string', required: true } },
          } },
        },
      },
      sourceJobId: { type: 'string', description: 'Copy sourceJobId from a failed main retry together with onlyMain to reuse its settings.' },
      range: {
        type: 'string',
        enum: ['main', 'sku', 'main-sku', 'images', 'all'],
        description: 'Generate cloud main images, local SKU, both, detail pages, or all three. Honor the user selection. Images requires workflowId; use the exact template id from the user request.',
      },
      mainBackend: { type: 'string', enum: ['cloud', 'comfyui'], description: 'Optional explicit main renderer. Uses the deployment default, normally cloud; SKU stays local. Never switch after a cloud failure unless the user requests it.' },
      parameters: {
        type: 'object',
        description: 'Copy the user-confirmed parameters object exactly. Never guess facts or read parameter history for this run. Empty strings hide fields; all empty or omitted skips the parameter page.',
        additionalProperties: false,
        properties: {
          code: { type: 'string', required: true },
          brand: { type: 'string', required: true },
          name: { type: 'string', required: true },
          material: { type: 'string', required: true },
          size: { type: 'string', required: true },
        },
      },
      relativePath: {
        type: 'string',
        required: true,
        description: 'Product folder path relative to PRODUCT_SOURCE_ROOT / sourceRoot '
          + '(for example `123` or `brand/123`). '
          + '`【商品套图-原图-运营】/<code>` is that operations folder itself; copy it unchanged. '
          + 'Its images are the folder\'s direct files, not an `原图/` child.',
      },
      workflowId: {
        type: 'string',
        description: `Template bundle id under templatesDir. Defaults to ${DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID}.`,
      },
      onlyMain: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional main-image source stems to rerun or explicitly confirm as whole products; names without file extensions, for example 329A6810_1.',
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
      schema: backgroundJobToolOutputSchema(),
      render: (_args, value) => [{
        type: 'text',
        text: `started background product-set job ${value.jobId}; `
          + (downloads
            ? 'wait for the in-session completion notice, then call job_output once. '
              + 'Tell the user one short sentence such as 「开始做了，做好告诉你」. '
            : 'a succeeded run delivers its path on the result card without a completion notice; '
              + 'only non-success outcomes notify, then call job_output once. '
              + 'Tell the user one short sentence such as 「开始做了，完成后结果卡会显示成品路径」. ')
          + 'Do not mention staging folders, slot ids, or logs.',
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
    async execute(args: ProductSetArgs, exec) {
      const relativePath = typeof args.relativePath === 'string' ? args.relativePath.trim() : ''
      if (relativePath === '') throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product_set: relativePath must be a non-empty string')
      if (exec.signal.aborted) {
        const error = new HarnessError('tool call aborted', TOOL_ABORTED)
        error.name = 'AbortError'
        throw error
      }
      if (exec.agent === undefined) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product_set: a live owner Session is required')
      const workflowId = typeof args.workflowId === 'string' && args.workflowId.trim() !== ''
        ? args.workflowId.trim() : DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID
      const started = await ctx.productPipeline.start({ sessionId: exec.agent.id, relativePath, workflowId,
        ...(args.colors === undefined ? {} : { colors: args.colors }),
        ...(args.sourceJobId === undefined ? {} : { sourceJobId: args.sourceJobId }),
        ...(args.parameters === undefined ? {} : { parameters: args.parameters }),
        ...(args.range === undefined ? {} : { range: args.range }),
        ...(args.mainBackend === undefined ? {} : { mainBackend: args.mainBackend }),
        ...(args.onlyMain === undefined ? {} : { onlyMain: args.onlyMain }),
        ...(args.retryMain === undefined ? {} : { retryMain: args.retryMain }),
        ...(args.onlySlots === undefined ? {} : { onlySlots: args.onlySlots }),
      })
      if (!started.ok) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('message' in started.error ? started.error.message : 'product_set: owner Session is unavailable')
      return { kind: 'background', jobId: started.value.jobId } satisfies ProductSetBackgroundValue

    },
  }))
}
