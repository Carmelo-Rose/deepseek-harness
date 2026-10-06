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
import type { ProductParameters } from '@deepseek-ai/dsh-product-pipeline/types'
import { DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID } from '@deepseek-ai/dsh-product-pipeline'
import { backgroundJobToolOutputSchema, defineTool, TOOL_ABORTED } from '@deepseek-ai/dsh-tools'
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
  /** Exact operator-confirmed facts; never infer missing fields from photos or history. */
  parameters?: ProductParameters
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
 * Strip implementation paths and slot-id prefixes from a kernel failure string.
 * @param reason - kernel or vendor message.
 * @returns a short phrase safe to show the operator.
 */
function briefReason(reason: string): string {
  return reason
    .replace(/\S*\.dsh-images\S*/gu, '')
    .replace(/^product-pipeline:\s*/u, '')
    .replace(/model slot \d{2} failed:\s*/iu, '')
    .replace(/page remains incomplete; include it in the next retry/giu, '页面不齐')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * Deduplicate brief reasons while keeping first-seen order.
 * @param values - already-shortened reasons.
 * @returns unique non-empty reasons.
 */
function uniqueReasons(values: readonly string[]): string[] {
  return [...new Set(values.filter(value => value !== ''))]
}

/** Fence info string for the copyable output-directory block. */
const OUTPUT_DIRECTORY_FENCE = 'text'

/** Label introducing the copyable output-directory block. */
const OUTPUT_DIRECTORY_LABEL = '成品目录：'

/**
 * Append the published detail tree as a fenced block.
 *
 * The chat renders every fence with a copy button, so the operator gets the
 * network-drive directory in one click instead of selecting it out of a
 * sentence. The path is given verbatim — never shortened, joined, or
 * re-normalized — because it is pasted into a file manager.
 * @param summary - one- or two-sentence Chinese completion text.
 * @param publishedRoot - published detail tree, absent when nothing landed.
 * @returns the summary, plus the directory block when a tree was published.
 */
function withOutputDirectory(summary: string, publishedRoot: string | undefined, download?: ProductSetDownload): string {
  if (publishedRoot === undefined || publishedRoot.trim() === '') return summary
  if (download !== undefined) return [summary, withDownloadLink(download)].join('\n')
  return [summary, OUTPUT_DIRECTORY_LABEL, `\`\`\`${OUTPUT_DIRECTORY_FENCE}`, publishedRoot, '```'].join('\n')
}

/** Browser delivery of a published set on Hosts without a shared output drive. */
export interface ProductSetDownload {
  /** Document-relative ZIP route for the product. */
  readonly href: string
  /** Archive name shown as the link text, without `.zip`. */
  readonly name: string
}

/** Label introducing the download link on upload Hosts. */
const DOWNLOAD_LABEL = '成品下载：'

/**
 * The download line replacing the directory block: the published folder lives
 * on the Host's own disk, which the operator cannot open.
 * @param download - route and archive name for the product.
 * @returns one Markdown line with the ZIP link.
 */
function withDownloadLink(download: ProductSetDownload): string {
  return `${DOWNLOAD_LABEL}[${download.name}.zip](${download.href})（也可在商品套图面板对应货号上点「下载成品」）`
}

/**
 * Render a completed pipeline result for `job_output` and completion notices.
 * One or two short Chinese sentences — success, or what still failed after
 * in-run retries — followed by the published directory as a fenced, copyable
 * block whenever at least one branch published — or, on upload Hosts, by a
 * ZIP download link instead. Omits recovery directories, staging paths, slot
 * dumps, and per-main diagnostics.
 * @param result - settled product-pipeline run.
 * @param download - ZIP link replacing the directory block on upload Hosts.
 * @returns UTF-8 text consumed by the jobs controller.
 */
export function renderProductSetJobOutput(result: ProductPipelineResult, download?: ProductSetDownload): string {
  const imagesFailed = result.failedSlots.length > 0
    || result.recoveryRoot !== undefined
    || result.failedBranches.some(branch => branch.branch === 'images')
  const mainFailed = result.failedMain.length > 0
    || result.failedBranches.some(branch => branch.branch === 'main')
  const skuFailed = result.failedBranches.some(branch => branch.branch === 'sku')
  if (!imagesFailed && !mainFailed && !skuFailed) {
    return withOutputDirectory(`${result.relativePath} 套图已完成。`, result.publishedRoot, download)
  }
  const parts: string[] = []
  if (!mainFailed && !skuFailed && result.range !== 'images' && (result.mains.length > 0 || result.skus.length > 0)) {
    parts.push('主图和 SKU 已完成')
  } else if (mainFailed) {
    parts.push(result.failedMain.length > 0
      ? `主图失败 ${String(result.failedMain.length)} 张`
      : '主图失败')
  }
  if (skuFailed) parts.push('SKU 失败')
  if (imagesFailed) {
    const fromSlots = result.failedSlots.map(slot => briefReason(slot.reason))
    const fromBranch = result.failedBranches
      .filter(branch => branch.branch === 'images')
      .map(branch => briefReason(branch.reason))
    const reasons = uniqueReasons([...fromSlots, ...fromBranch])
    parts.push(reasons.length === 0 ? '详情图没生成成功' : `详情图没生成成功：${reasons.join('；')}`)
  }
  return withOutputDirectory(`${result.relativePath} ${parts.join('。')}。`, result.publishedRoot, download)
}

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
    : 'When it carries a 成品目录 fenced block, copy '
      + 'that block verbatim into your reply, as the last thing you say: the operator opens the '
      + 'network drive by copying the path out of it, so never rewrite, shorten, translate, or '
      + 'reformat the path, and never replace the block with prose. '
  ctx.tools.register(defineTool({
    name: 'product_set',
    description:
      'Start one product-set image pipeline for a relative product folder under the Host '
      + 'source root (原图 → 主图/SKU/images). Call when the user asks to make a product set, '
      + 'including prompts like `请制作商品套图：<relativePath>`. Returns a background job id '
      + 'immediately. Reply to the user in one short sentence (for example 「开始做了，做好告诉你」) '
      + 'and stop; a run can take many minutes. Failed detail pages retry up to three times inside '
      + 'the job; do not start another product_set for the same failure unless the user asks. '
      + 'You are notified in-session when the job finishes; then call job_output once and relay '
      + 'that text in one or two short sentences. '
      + deliveryRule
      + 'Do not mention .dsh-images, '
      + 'recovery folders, slot ids, hashes, templates internals, or logs. Do not busy-poll '
      + 'job_output, do not sleep on the job, and do not set wait:true (the default wait is far '
      + 'shorter than a product-set).',
    parameters: {
      range: {
        type: 'string',
        enum: ['main-sku', 'images', 'all'],
        description: 'Generate main images and SKU only, images details only, or all three. Honor the user selection. Images requires workflowId; use the exact template id from the user request.',
      },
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
      schema: backgroundJobToolOutputSchema(),
      render: (_args, value) => [{
        type: 'text',
        text: `started background product-set job ${value.jobId}; `
          + 'wait for the in-session completion notice, then call job_output once. '
          + 'Tell the user one short sentence such as 「开始做了，做好告诉你」. '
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
        ...exec.agent ? { owner: exec.agent.id } : {},
        run: () => ({
          cancel: () => { controller.abort() },
          done: ctx.productPipeline.run({
            relativePath,
            workflowId,
            ...(args.parameters === undefined ? {} : { parameters: args.parameters }),
            ...(args.range === undefined ? {} : { range: args.range }),
            signal: controller.signal,
            ...args.onlyMain === undefined ? {} : { onlyMain: args.onlyMain },
            ...args.retryMain === undefined ? {} : { retryMain: args.retryMain },
            ...args.onlySlots === undefined ? {} : { onlySlots: args.onlySlots },
          }).then(
            result => ({
              status: 'completed' as const,
              result: renderProductSetJobOutput(result, downloads
                ? { href: ctx.productPipeline.downloadHref(relativePath), name: relativePath.split('/').at(-1) ?? relativePath }
                : undefined),
              ...result.failedBranches.length > 0 || result.failedMain.length > 0 || result.failedSlots.length > 0
                ? { detail: 'partial-success' }
                : {},
            }),
            (error: unknown) => {
              if (controller.signal.aborted) {
                return { status: 'killed' as const, detail: 'cancelled', result: '商品套图已取消。' }
              }
              const failure = error instanceof Error ? error : new Error(String(error))
              const reason = briefReason(failure.message) || '未知错误'
              return {
                status: 'failed' as const,
                detail: failure.message,
                result: `${relativePath} 套图没生成成功：${reason}。`,
              }
            },
          ),
        }),
      })
      return Promise.resolve({ kind: 'background' as const, jobId: id } satisfies ProductSetBackgroundValue)
    },
  }))
}
