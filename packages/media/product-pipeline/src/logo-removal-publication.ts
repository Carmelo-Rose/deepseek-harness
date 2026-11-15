/** Browser-safe reader for the logo-removal publication snapshot shared by the host route and the conversation card. */
import type { LogoRemovalPublication, LogoRemovalPublicationItem } from './types.ts'

const VERDICTS = ['has-logo', 'needs-confirm', 'no-logo', 'ignored'] as const
const STATUSES = ['pending', 'queued', 'processing', 'done', 'failed', 'skipped'] as const
const PHASES = ['draft', 'running', 'done'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && allowed.some(item => item === value)
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * Read an auto-submit or status JSON body into the conversation snapshot.
 * @param payload - parsed `{ ok, value }` body.
 * @returns the snapshot, or undefined when the body is not that snapshot.
 */
export function readLogoRemovalPublication(payload: unknown): LogoRemovalPublication | undefined {
  if (!isRecord(payload) || !isRecord(payload.value)) return undefined
  const value = payload.value
  if (typeof value.id !== 'string' || value.id.length === 0 || !isOneOf(value.phase, PHASES)) return undefined
  if (typeof value.outputDir !== 'string' || value.outputDir.length === 0) return undefined
  if (!finiteNumber(value.processCount) || !finiteNumber(value.estimateMinutes) || !finiteNumber(value.completedCount)
    || !finiteNumber(value.totalCount) || !finiteNumber(value.remainingMinutes) || !finiteNumber(value.concurrency)
    || !finiteNumber(value.secondsPerImage) || !Array.isArray(value.items)) return undefined
  const items: LogoRemovalPublicationItem[] = []
  for (const item of value.items) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.ignored !== 'boolean') return undefined
    if (!isOneOf(item.verdict, VERDICTS) || !isOneOf(item.status, STATUSES)) return undefined
    if (item.error !== undefined && typeof item.error !== 'string') return undefined
    items.push({
      id: item.id, name: item.name, verdict: item.verdict, status: item.status, ignored: item.ignored,
      ...(typeof item.error === 'string' ? { error: item.error } : {}),
    })
  }
  return {
    id: value.id, phase: value.phase, outputDir: value.outputDir, processCount: value.processCount,
    estimateMinutes: value.estimateMinutes, completedCount: value.completedCount, totalCount: value.totalCount,
    remainingMinutes: value.remainingMinutes, concurrency: value.concurrency, secondsPerImage: value.secondsPerImage,
    items,
  }
}

/** Counts the result card and the progress page both display. */
export interface LogoRemovalCounts {
  readonly succeeded: number
  readonly failed: number
  readonly skipped: number
}

/**
 * Count finished, unfinished, and no-logo images once.
 * Ignored files are left out. While the batch is still running, only
 * `failed` rows count as unfinished so a queued image is not called incomplete.
 * @param items - publication or status rows.
 * @param phase - batch phase.
 * @returns the three counts.
 */
export function logoRemovalCounts(
  items: readonly { readonly status?: string; readonly ignored?: boolean }[],
  phase: string,
): LogoRemovalCounts {
  let succeeded = 0
  let failed = 0
  let skipped = 0
  for (const item of items) {
    if (item.ignored === true) continue
    if (item.status === 'done') succeeded += 1
    else if (item.status === 'skipped') skipped += 1
    else if (item.status === 'failed' || phase === 'done') failed += 1
  }
  return { succeeded, failed, skipped }
}

/**
 * Format the shared count sentence.
 * The function is embedded in the progress page, so it cannot call another function.
 * @param counts - counts from {@link logoRemovalCounts}.
 * @param language - `en` or anything else, which is Chinese.
 * @returns the one sentence both surfaces show after the batch ends.
 */
export function logoCountLine(counts: LogoRemovalCounts, language: string): string {
  const english = language === 'en'
  const base = english
    ? `Succeeded ${String(counts.succeeded)} · Incomplete ${String(counts.failed)}`
    : `成功 ${String(counts.succeeded)} 张 · 未完成 ${String(counts.failed)} 张`
  if (counts.skipped <= 0) return base
  return english ? `${base} · No logo ${String(counts.skipped)}` : `${base} · 无 logo ${String(counts.skipped)} 张`
}

/**
 * Map one stored English `item.error` to the sentence the operator sees.
 * Matching is by inclusion, in the order of the copy table, and never returns the English or a path.
 * The function is embedded in the progress page, so it cannot call another function.
 * @param error - stored English reason. Absent uses the generic sentence.
 * @param language - `en` or anything else, which is Chinese.
 * @returns the operator-facing sentence.
 */
export function logoItemFailureLine(error: string | undefined, language: string): string {
  const text = (error ?? '').toLowerCase()
  const english = language === 'en'
  if (text.includes('logo location is uncertain')) {
    return english
      ? 'The logo position was not certain, so this image was not changed. The original was kept.'
      : '没认准 logo 位置，这张没改，原图已保留'
  }
  if (text.includes('logo box is missing')) {
    return english
      ? 'No logo position was found, so this image was not changed. The original was kept.'
      : '没找到 logo 位置，这张没改，原图已保留'
  }
  if (text.includes('logo red remains inside the box')) {
    return english
      ? 'The logo was not fully removed. The original was kept.'
      : 'logo 没去干净，已保留原图'
  }
  if (text.includes('comfyui is not configured')) {
    return english
      ? 'This image has a patterned background and needs the advanced repair service, which is off. Contact an administrator.'
      : '这张背景有花纹，需要高级修复服务，当前未开启，请联系管理员'
  }
  if ((text.includes('comfyui workflow') && text.includes('is missing'))
    || (text.includes('workflow placeholder') && text.includes('has no value'))) {
    return english
      ? 'The advanced repair service is not fully configured. Contact an administrator.'
      : '高级修复服务配置不完整，请联系管理员'
  }
  if (text.includes('comfyui job timed out')) {
    return english
      ? 'The advanced repair service timed out. Retry this image later.'
      : '高级修复服务超时，请稍后单张重试'
  }
  if (text.includes('comfyui') || text.includes('logo inpaint returned no image')) {
    return english
      ? 'The advanced repair service did not finish this image. Retry this image later.'
      : '高级修复服务没有完成这张，请稍后单张重试'
  }
  if (text.includes('accepts png and jpeg only') || text.includes('could not read the image size')
    || text.includes('raster is shorter than its size')) {
    return english
      ? 'The image could not be read. Try the original JPG or PNG again.'
      : '图片读不出来，请换成 JPG 或 PNG 原图再试'
  }
  if (text.includes('inpaint returned a different crop size') || text.includes('inpaint changed the crop size')) {
    return english
      ? 'The repaired image has the wrong size. The original was kept. Retry this image.'
      : '修复结果尺寸不对，已保留原图，请单张重试'
  }
  if (text.includes('could not export image')) {
    return english
      ? 'The finished image could not be saved. Contact an administrator.'
      : '成品没能保存，请联系管理员'
  }
  return english
    ? 'This image was not processed. The original was kept. Retry this image.'
    : '这张没处理成功，原图已保留，请单张重试'
}

/**
 * Whether retry must stay hidden because the host rejects another attempt.
 * @param error - stored English reason.
 * @returns whether the reason is an uncertain logo location.
 */
export function logoLocationUncertain(error: string | undefined): boolean {
  return (error ?? '').toLowerCase().includes('logo location is uncertain')
}

/** Browser key written when the operator switches language on the progress page. */
export const LOGO_PAGE_LANGUAGE_KEY = 'dsh.logo-page.lang'

/** Browser key mirroring the main interface language for the progress page. */
export const LOGO_MAIN_LANGUAGE_KEY = 'dsh.locale.preference'

/** Browser key the main interface already uses for the open session. */
export const LOGO_SESSION_SELECTION_KEY = 'dsh.sessions.current'

/**
 * Choose the progress page language.
 * An explicit choice on the page wins, then the main interface, then the link, then the browser.
 * The function is embedded in the page, so it cannot call another function.
 * @param input - stored page choice, mirrored main language, `lang` query, and browser language.
 * @returns `zh` or `en`.
 */
export function selectLogoPageLanguage(input: {
  readonly page?: string | null
  readonly main?: string | null
  readonly requested?: string | null
  readonly browser?: string | null
}): 'zh' | 'en' {
  const normalize = (value: string | null | undefined): 'zh' | 'en' | undefined => {
    if (value === null || value === undefined) return undefined
    const text = value.trim().toLowerCase()
    if (text === 'zh' || text.startsWith('zh-') || text.startsWith('zh_')) return 'zh'
    if (text === 'en' || text.startsWith('en-') || text.startsWith('en_')) return 'en'
    return undefined
  }
  return normalize(input.page) ?? normalize(input.main) ?? normalize(input.requested)
    ?? ((input.browser ?? '').toLowerCase().startsWith('en') ? 'en' : 'zh')
}
