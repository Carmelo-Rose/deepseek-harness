/**
 * Model-facing 1688 → Dewu sourcing tools.
 *
 * `alibaba_catalog` reads one supplier page through the external `catalog.mjs`
 * CLI: without a category it returns the category list so the model can ask
 * the user which one to screen, and with a category it returns the offers it
 * collected together with their downloaded main images.
 *
 * `dewu_sourcing_run` starts the whole screening batch as a background
 * `ctx.jobs` task: catalog → per-offer Dewu image search → Ark same-product
 * judgement → report files. It returns a job id immediately, because one batch
 * drives a physical phone and takes minutes per offer.
 *
 * Both tools consume external trees outside the tenant sandbox root, so the
 * report tree and the two bridge trees are read and written through
 * `node:fs/promises` instead of `ctx.fs`.
 *
 * Stateless — nothing is appended to the session log beyond the tool-call
 * events the registry owns. Named exports preserve loader injection metadata.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-jobs'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { defineTool, TOOL_ABORTED } from '@deepseek-ai/dsh-tools'
import { listCatalogCategories, listCatalogOffers } from './catalog.ts'
import { Config, resolveSourcingConfig } from './config.ts'
import { renderSourcingJobOutput, runSourcing } from './run.ts'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap {
    'dewu-sourcing': 'dewu-sourcing'
  }
}

/** Cordis plugin name. */
export const name = 'tool-dewu-sourcing'
/** Services this plugin requires before it can register the tools. */
export const inject = ['tools', 'subprocess']

export { Config, resolveDeviceSerials, resolveSourcingConfig } from './config.ts'
export type { ResolvedSourcingConfig } from './config.ts'
export type { CdpEnsureResult } from './cdp.ts'
export {
  ensureCdpBrowser,
  launchChromeStartCmd,
  probeCdpEndpoint,
  resolveChromeStartCmd,
} from './cdp.ts'
export type { CatalogCategory, CatalogItem, CatalogListing } from './catalog.ts'
export { listCatalogCategories, listCatalogOffers } from './catalog.ts'
export type { JudgeCandidate, JudgeFailed, JudgeMatch, JudgeNone, JudgeOutcome, JudgeSettings } from './judge.ts'
export { judgeSameProduct, resolveJudgeApiKey } from './judge.ts'
export type { SourcingRow, SourcingState, SourcingStatus, SourcingTally } from './report.ts'
export { readSourcingRows, renderReportCsv, resolveReportDir, sourcingRunSlug, tallySourcing, writeSourcingReport } from './report.ts'
export type { QualifiedGalleryItem, SourcingRequest, SourcingRunResult } from './run.ts'
export {
  QUALIFIED_GALLERY_LIMIT,
  markdownLocalImagePath,
  projectQualifiedGallery,
  renderSourcingJobOutput,
  runSourcing,
} from './run.ts'

/** `alibaba_catalog` tool arguments. */
export interface AlibabaCatalogArgs {
  /** 1688 factory or catalog URL. */
  url: string
  /** Category to collect offers from; omit to list the categories instead. */
  category?: string
  /** Maximum offers to collect; defaults to the configured `defaultLimit`. */
  limit?: number
}

/** `dewu_sourcing_run` tool arguments. */
export interface DewuSourcingRunArgs {
  /** 1688 factory or catalog URL. */
  url: string
  /** Category to screen. */
  category: string
  /** Maximum offers to screen; defaults to the configured `defaultLimit`. */
  limit?: number
}

/** One offer on the `alibaba_catalog` output value. */
export interface AlibabaCatalogOffer {
  /** 1688 offer id. */
  offerId: string
  /** Offer title. */
  title: string
  /** Canonical 1688 detail link. */
  productUrl: string
  /** Absolute path of the downloaded main image on the bridge machine. */
  imagePath: string
}

/** Canonical `alibaba_catalog` output value. */
export interface AlibabaCatalogValue {
  /** `categories` when the call omitted a category, `offers` when it named one. */
  mode: 'categories' | 'offers'
  /** Category rows; empty in `offers` mode. */
  categories: Array<{ name: string; count?: number }>
  /** Category the CLI matched; empty in `categories` mode. */
  category: string
  /** Catalog run id; empty in `categories` mode. */
  runId: string
  /** Absolute catalog output directory; empty in `categories` mode. */
  outDir: string
  /** Collected offers; empty in `categories` mode. */
  items: AlibabaCatalogOffer[]
}

/** Canonical `dewu_sourcing_run` acknowledgement. */
export interface DewuSourcingBackgroundValue {
  /** Discriminant, mirroring the other background-job tools. */
  readonly kind: 'background'
  /** Job id to read once the in-session completion notice arrives. */
  readonly jobId: string
}

/**
 * Project the catalog value into its model-facing text summary.
 * @param value - the canonical output value.
 * @returns the text block content.
 */
function formatCatalogText(value: AlibabaCatalogValue): string {
  if (value.mode === 'categories') {
    if (value.categories.length === 0) return '这个 1688 页面没有解析出任何品类，请让用户确认链接是工厂页或商品目录页。'
    const rows = value.categories.map(category =>
      category.count === undefined ? `- ${category.name}` : `- ${category.name}（${String(category.count)} 个商品）`)
    return [`该店铺共 ${String(value.categories.length)} 个品类：`, ...rows, '把这份品类清单原样给用户，问他要筛哪个品类，不要自己挑。'].join('\n')
  }
  const rows = value.items.map((item, index) => `${String(index + 1)}. ${item.title || item.offerId} ${item.productUrl}`)
  return [
    `品类「${value.category}」取到 ${String(value.items.length)} 个商品（catalog run ${value.runId}，目录 ${value.outDir}）：`,
    ...rows,
  ].join('\n')
}

/**
 * Validate the optional per-call offer cap.
 * @param tool - the calling tool name used in the error text.
 * @param limit - the raw argument value.
 * @param fallback - the configured default used when the argument is absent.
 * @returns the effective offer cap.
 * @throws when the argument is present but not a positive integer up to 200.
 */
function resolveLimit(tool: string, limit: number | undefined, fallback: number): number {
  if (limit === undefined) return fallback
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error(`${tool}: limit must be an integer between 1 and 200, got ${JSON.stringify(limit)}`)
  }
  return limit
}

/**
 * Require a non-empty trimmed string argument.
 * @param tool - the calling tool name used in the error text.
 * @param field - the argument name used in the error text.
 * @param value - the raw argument value.
 * @returns the trimmed value.
 * @throws when the argument is missing or blank.
 */
function requireText(tool: string, field: string, value: unknown): string {
  /* v8 ignore next -- defineTool schema admits only strings; non-strings never reach the body */
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') throw new Error(`${tool}: ${field} must be a non-empty string`)
  return text
}

/**
 * Register `alibaba_catalog` and `dewu_sourcing_run` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry and the optional job registry.
 * @param config - plugin configuration; schemastery has already applied every default.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = resolveSourcingConfig(config, process.cwd())

  ctx.tools.register(defineTool({
    name: 'alibaba_catalog',
    description: '读取一个 1688 工厂页或商品目录页（附着服务机上已人工登录的 Chrome）。'
      + '不传 category 时只返回品类清单：这种情况下把品类原样列给用户，问他要筛哪个品类，不要自己猜、不要直接开始筛款。'
      + '传了 category 时返回该品类的商品清单和已下载到服务机的主图路径。'
      + '被 1688 验证码/风控拦下时会返回原因和截图路径，需要人在浏览器里过掉后重试。'
      + '这个工具只抓目录，不做得物比对；要筛款用 dewu_sourcing_run。',
    parameters: {
      url: {
        type: 'string',
        required: true,
        description: '1688 factory or catalog page URL, for example https://sale.1688.com/factory/card.html?memberId=...',
      },
      category: {
        type: 'string',
        description: 'Category to collect offers from, matched by inclusion (`帽子` matches `帽子/头巾`). Omit to list the categories instead.',
      },
      limit: {
        type: 'integer',
        description: `Maximum offers to collect. Defaults to ${String(resolved.defaultLimit)}.`,
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', enum: ['categories', 'offers'], required: true },
          categories: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                name: { type: 'string', required: true },
                count: { type: 'integer' },
              },
            },
          },
          category: { type: 'string', required: true },
          runId: { type: 'string', required: true },
          outDir: { type: 'string', required: true },
          items: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                offerId: { type: 'string', required: true },
                title: { type: 'string', required: true },
                productUrl: { type: 'string', required: true },
                imagePath: { type: 'string', required: true },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: formatCatalogText(value) }],
    },
    timeoutMs: resolved.timeoutMs,
    presentCall: args => ({
      card: 'generic',
      title: '1688 目录',
      kind: 'other',
      rawInput: args.category === undefined ? args.url : `${args.url} · ${args.category}`,
    }),
    presentResult: (_args, result) => ({
      card: 'generic',
      title: '1688 目录',
      content: result.content,
    }),
    async execute(args: AlibabaCatalogArgs, exec) {
      const url = requireText('alibaba_catalog', 'url', args.url)
      const category = typeof args.category === 'string' ? args.category.trim() : ''
      if (category === '') {
        const categories = await listCatalogCategories(ctx, resolved, exec.signal, url)
        return {
          mode: 'categories' as const,
          categories: categories.map(entry => entry.count === undefined ? { name: entry.name } : { name: entry.name, count: entry.count }),
          category: '',
          runId: '',
          outDir: '',
          items: [],
        } satisfies AlibabaCatalogValue
      }
      const limit = resolveLimit('alibaba_catalog', args.limit, resolved.defaultLimit)
      const listing = await listCatalogOffers(ctx, resolved, exec.signal, { url, category, limit })
      return {
        mode: 'offers' as const,
        categories: [],
        category: listing.category === '' ? category : listing.category,
        runId: listing.runId,
        outDir: listing.outDir,
        items: listing.items.map(item => ({
          offerId: item.offerId,
          title: item.title,
          productUrl: item.productUrl,
          imagePath: item.imagePath,
        })),
      } satisfies AlibabaCatalogValue
    },
  }))

  ctx.tools.register(defineTool({
    name: 'dewu_sourcing_run',
    description: '批量筛款：抓 1688 某个品类的商品 → 每个商品的主图推到手机上做得物以图搜图 → 视觉模型判断得物 Top5 里有没有同款 '
      + '→ 把「无同款（可做）/有同款（不建议做）/筛选异常（可重跑）」写成 report.csv、qualified.txt 和主图与截图落盘。'
      + '必须先知道用户要筛哪个品类；用户没说时先用 alibaba_catalog 列品类并问他，不要自己猜。'
      + '立即返回一个后台 job id——确认已开始就停下，一批要跑好几分钟。'
      + '任务结束时会在会话里通知你，那时候调一次 job_output 读结果：输出含统计行、报告路径，以及无同款清单'
      + '（主图 markdown 图片 + 1688 链接）。把无同款清单原样写入回复，让用户直接看见主图和可点链接；'
      + '不要改成只有标题、没有图片、没有链接的表格。'
      + '不要反复 poll job_output、不要 sleep 等它、不要传 wait:true。'
      + '得物侧可按配置的多台手机并行；某一台风控/验证码只停那一路，其他账号继续，需要人处理完那台手机后再重跑同一条命令（已完成的商品会自动跳过）。'
      + '1688 目录被风控拦下时整批立刻停并在 job 输出里说明。',
    parameters: {
      url: {
        type: 'string',
        required: true,
        description: '1688 factory or catalog page URL to screen.',
      },
      category: {
        type: 'string',
        required: true,
        description: 'Category to screen, matched by inclusion (`帽子` matches `帽子/头巾`). Ask the user when they did not name one.',
      },
      limit: {
        type: 'integer',
        description: `Maximum offers to screen. Defaults to ${String(resolved.defaultLimit)}.`,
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
        text: `已启动后台筛款任务 ${value.jobId}；等会话里的完成通知，然后调一次 job_output 读结果`,
      }],
    },
    presentCall: args => ({
      card: 'generic',
      title: '得物筛款',
      kind: 'other',
      rawInput: `${args.url} · ${args.category}`,
    }),
    presentResult: (_args, result) => ({
      card: 'generic',
      title: '得物筛款',
      content: result.content,
    }),
    execute(args: DewuSourcingRunArgs, exec) {
      const url = requireText('dewu_sourcing_run', 'url', args.url)
      const category = requireText('dewu_sourcing_run', 'category', args.category)
      const limit = resolveLimit('dewu_sourcing_run', args.limit, resolved.defaultLimit)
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
      const jobId = jobs.start({
        kind: 'dewu-sourcing',
        label: `dewu-sourcing ${category}`,
        /* v8 ignore next -- owner forwarding needs a live AgentRegistry; unowned jobs cover start/settle here */
        ...exec.agent ? { owner: exec.agent } : {},
        run: () => ({
          cancel: () => { controller.abort() },
          done: runSourcing(ctx, resolved, { url, category, limit }, controller.signal).then(
            result => ({
              status: 'completed' as const,
              output: renderSourcingJobOutput(result),
              ...result.stoppedReason === undefined && result.tally.failed === 0 ? {} : { detail: 'partial-success' },
            }),
            (error: unknown) => {
              if (controller.signal.aborted) {
                return { status: 'killed' as const, detail: 'cancelled', output: '筛款已取消' }
              }
              const failure = error instanceof Error ? error : new Error(String(error))
              return { status: 'failed' as const, detail: failure.message, output: failure.message }
            },
          ),
        }),
      })
      return Promise.resolve({ kind: 'background' as const, jobId } satisfies DewuSourcingBackgroundValue)
    },
  }))
}
