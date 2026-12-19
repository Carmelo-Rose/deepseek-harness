/** Durable product-job output for tools and Remote starts. @module @deepseek-ai/dsh-product-pipeline/job-output */
import type { ProductPipelineResult } from './pipeline.ts'
import type { ProductPipelineMainOutcome } from './types.ts'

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

function mainFailureDetails(failed: readonly {
  readonly name: string
  readonly reason: string
  readonly attempts?: number | null
  readonly retryable?: boolean
}[]): string[] {
  if (failed.length === 0) return []
  const parts = [`未完成原图：${failed.map((frame) => {
    const attempts = frame.attempts == null ? '尝试次数未记录' : `已尝试 ${String(frame.attempts)} 次`
    return `${frame.name}（${attempts}）：${briefReason(frame.reason)}`
  }).join('；')}`]
  const retryable = failed.filter(frame => frame.retryable === true)
  if (retryable.length > 0) parts.push(`可选择「仅重新生成失败图片」重试 ${retryable.map(frame => frame.name).join('、')}，已成功图片保留`)
  return parts
}

/** Verified delivery and unfinished work after the pipeline stopped outside normal settlement. */
export interface InterruptedProductSetOutput {
  readonly relativePath: string
  readonly main?: ProductPipelineMainOutcome
  readonly publishedFiles: readonly string[]
  readonly cancelled: boolean
  readonly unresolved: boolean
  readonly reason: string
}

/**
 * Report interrupted work without describing confirmed delivery as an admission failure.
 * @param result - verified publication facts and retained source states.
 * @param publishedRoot - destination directory, included only after confirmed delivery.
 * @param download - ZIP link used instead of a shared directory.
 * @returns user-facing completion counts, source failures and safe next actions.
 */
export function renderInterruptedProductSetJobOutput(
  result: InterruptedProductSetOutput, publishedRoot: string, download?: ProductSetDownload,
): string {
  let summary = '生成失败'
  if (result.cancelled) summary = '商品任务已取消，已完成成品保留'
  else if (result.publishedFiles.length > 0) summary = `部分成功，已交付 ${String(result.publishedFiles.length)} 张，已完成成品保留`
  const parts = [summary]
  if (result.main !== undefined) {
    parts.push(`主图成功 ${String(result.main.completed)}/${String(result.main.planned)} 张`)
    parts.push(...mainFailureDetails(result.main.failed))
  }
  parts.push(briefReason(result.reason))
  parts.push(result.unresolved ? '部分云端任务结果尚未确认，请先核查原任务，勿重复提交' : '只重试已确认失败的图片')
  return withOutputDirectory(`${result.relativePath} ${parts.join('。')}。`,
    result.publishedFiles.length === 0 ? undefined : publishedRoot, download)
}

/**
 * Render a completed pipeline result for `job_output` and completion notices.
 * Failure reports identify partial delivery, source names, known attempt counts,
 * and safe next actions. Successful shared-directory delivery returns only the
 * verbatim path fence; other published output includes its directory or ZIP link.
 * Recovery paths and internal slot metadata are omitted.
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
    if (download === undefined && result.publishedRoot !== undefined && result.publishedRoot.trim() !== '') {
      return `\`\`\`${OUTPUT_DIRECTORY_FENCE}\n${result.publishedRoot}\n\`\`\``
    }
    let rangeLabel = '套图'
    if (result.range === 'main') rangeLabel = '主图'
    else if (result.range === 'sku') rangeLabel = 'SKU'
    return withOutputDirectory(`${result.relativePath} ${rangeLabel}已完成。`, result.publishedRoot, download)
  }
  const delivered = (result.mains.length > 0 && !result.failedBranches.some(branch => branch.branch === 'main'))
    || (result.skus.length > 0 && !skuFailed) || (!imagesFailed && result.slots.length > 0)
  const parts: string[] = [delivered ? '部分成功，仍有图片未完成' : '生成失败']
  if (!mainFailed && !skuFailed && result.mains.length > 0 && result.skus.length > 0) {
    parts.push('主图和 SKU 已完成')
  } else if (!mainFailed && result.mains.length > 0) {
    parts.push('主图已完成')
  }
  if (!skuFailed && result.skus.length > 0 && (mainFailed || result.mains.length === 0)) parts.push('SKU 已完成')
  if (mainFailed) {
    if (result.failedMain.length > 0) {
      parts.push(`主图成功 ${String(result.mains.length)}/${String(result.mains.length + result.failedMain.length)} 张`)
    }
    parts.push(result.failedMain.length > 0
      ? `主图失败 ${String(result.failedMain.length)} 张`
      : '主图失败')
    parts.push(...mainFailureDetails(result.failedMain))
    const unknown = result.failedMain.filter(frame => frame.reasonCode === 'submission-outcome-unknown')
    if (unknown.length > 0) parts.push(`云端接单结果未知（${unknown.map(frame => frame.name).join('、')}），请先核查原任务，勿重复提交`)
    const selections = result.failedMain.filter(frame => frame.reasonCode === 'selection-required')
    if (selections.length > 0) parts.push(`请确认完整商品原图（${selections.map(frame => frame.name).join('、')}），再用 onlyMain=${JSON.stringify(selections.map(frame => frame.stem))} 重试；选择值不含扩展名`)
  }
  if (skuFailed) {
    const reasons = uniqueReasons(result.failedBranches.filter(branch => branch.branch === 'sku').map(branch => briefReason(branch.reason)))
    parts.push(reasons.length === 0 ? 'SKU 失败' : `SKU 失败：${reasons.join('；')}`)
    if (reasons.some(reason => /acceptance.*unknown|submission.*unknown|outcome.*unknown/iu.test(reason))) {
      parts.push('ComfyUI 接单结果未知，请先核查原任务，勿重复提交')
    }
  }
  if (imagesFailed) {
    const fromSlots = result.failedSlots.map(slot => briefReason(slot.reason))
    const fromBranch = result.failedBranches
      .filter(branch => branch.branch === 'images')
      .map(branch => briefReason(branch.reason))
    const reasons = uniqueReasons([...fromSlots, ...fromBranch])
    parts.push(reasons.length === 0 ? '详情图没生成成功' : `详情图没生成成功：${reasons.join('；')}`)
  }
  return withOutputDirectory(`${result.relativePath} ${parts.join('。')}。`, delivered ? result.publishedRoot : undefined, download)
}
