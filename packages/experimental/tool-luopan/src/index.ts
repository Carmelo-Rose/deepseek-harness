/**
 * Four model-facing tools reading the external luopan rank-monitor database:
 * `luopan_runs` lists collection rounds, `luopan_events` shows one round's
 * new entries and rank climbs, `luopan_board` reads a rank slice of one
 * round's board, and `luopan_product` follows one product's rank across
 * rounds.
 *
 * `luopan_events` and `luopan_board` answer different questions and neither
 * substitutes for the other: the event feed only holds products that moved, so
 * a board position nothing happened to appears only in `luopan_board`.
 *
 * The database belongs to the luopan Python collector and lives outside the
 * tenant sandbox root, so it is opened through `node:sqlite` directly rather
 * than through `ctx.fs`. The connection is `readOnly` and lazily created on
 * the first call, which keeps loading this plugin free of any machine-local
 * dependency — a tool-schema harvest never touches the file.
 *
 * Stateless beyond that connection: nothing is appended to the session log
 * except the tool-call events the registry owns, and the collector's
 * collection, diffing, and WeCom push stay entirely in the Python project.
 * Named exports preserve loader injection metadata.
 * @module @deepseek-ai/dsh-experimental-tool-luopan
 */

import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { AuthorizedLuopanReport } from './report-access.ts'
import {
  countReportBatchEvents,
  listReportBatchEvents,
  listReportBoardScopes,
  EVENT_TYPES,
  RANK_CHANGES,
  countBoardRows,
  countEvents,
  findProductTrends,
  latestRunId,
  latestSnapshotRunId,
  listEvents,
  listRuns,
  openCompassDatabase,
  readBoards,
  roundLabel,
} from './db.ts'
import type {
  BoardRange,
  LuopanBoardSlice,
  LuopanEvent,
  LuopanProductTrend,
  LuopanRun,
  ProductSelector,
} from './db.ts'
import { attachProductImages, imageRef, routeAcceptsImages, selectImageCandidates } from './images.ts'
import type { ImageBudget, ImageSource, LuopanImageMeta } from './images.ts'
import { formatBoard, formatEvents, formatProducts, formatRuns } from './format.ts'
import { boardPresentationMeta, eventsPresentationMeta } from './presentation.ts'

/** Cordis plugin name. */
export const name = 'tool-luopan'
/** Services this plugin requires before it can register its tools. */
export const inject = ['tools']

/** Largest row count any single call may ask for, protecting the result from a runaway argument. */
const MAX_ROWS = 200
/** Largest number of products one `luopan_product` call may resolve from a title match. */
const MAX_PRODUCTS = 20

/** Plugin config for the luopan board tools. */
export interface Config {
  /** Absolute path of the luopan collector's `compass.db` on this machine. */
  dbPath?: string
  /** `scope_key` prefix used when a call names none; `video` excludes the retired `card_order_*` boards. */
  defaultScopePrefix?: string
  /** Prefixes this deployment permits; an empty list denies every query. */
  allowedScopePrefixes?: string[]
  /** Rounds `luopan_runs` returns when the call names no limit. */
  runsLimit?: number
  /** Events `luopan_events` returns when the call names no limit. */
  eventsLimit?: number
  /** Board rows `luopan_board` returns when the call names no limit. */
  boardLimit?: number
  /** Products `luopan_product` resolves from a title match when the call names no limit. */
  productLimit?: number
  /** Rank observations `luopan_product` keeps per product; the newest are kept. */
  productPoints?: number
  /** Product images one events or board call may attach to the conversation card. */
  maxImages?: number
  /** Largest product image accepted, in bytes; the CDN URL states the size before any request. */
  maxImageBytes?: number
  /** Per-image download deadline in milliseconds. */
  imageTimeoutMs?: number
  /**
   * Whether product images reach the model. The conversation card downloads them unless this is
   * `never`. `auto` also feeds the model when `withImages` is set and the route declares image
   * input; `always` feeds the model whenever `withImages` is set; `never` skips download entirely.
   */
  attachImages?: string
  /** How long one statement waits for the collector's write lock, in milliseconds. */
  busyTimeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  dbPath: z.string().default('D:\\workspace\\claude\\code\\luopan\\data\\compass.db').description("Absolute path of the luopan collector's compass.db."),
  defaultScopePrefix: z.string().default('video').description('scope_key prefix used when a call names none (video excludes the retired card_order_* boards).'),
  allowedScopePrefixes: z.array(z.string()).default(['video']).description('Authorized scope prefixes; empty denies every query.'),
  runsLimit: z.number().default(10).description('Rounds luopan_runs returns when the call names no limit.'),
  eventsLimit: z.number().default(50).description('Events luopan_events returns when the call names no limit.'),
  boardLimit: z.number().default(30).description('Board rows luopan_board returns when the call names no limit.'),
  productLimit: z.number().default(5).description('Products luopan_product resolves from a title match when the call names no limit.'),
  productPoints: z.number().default(60).description('Rank observations luopan_product keeps per product (newest kept).'),
  maxImages: z.number().default(24).description('Product images one events or board call may attach to the conversation card.'),
  maxImageBytes: z.number().default(2_097_152).description('Largest product image accepted in bytes, judged from the CDN URL before downloading.'),
  imageTimeoutMs: z.number().default(15_000).description('Per-image download deadline in milliseconds.'),
  attachImages: z.string().default('auto').description('auto | always | never: card download unless never; model visibility also needs withImages (auto checks the calling route for image input).'),
  busyTimeoutMs: z.number().default(10_000).description("Milliseconds one statement waits for the collector's write lock."),
})

/** Config after schemastery applies field defaults and `attachImages` is narrowed. */
export type ResolvedConfig = Required<Omit<Config, 'attachImages'>> & {
  attachImages: 'auto' | 'always' | 'never'
}

/**
 * Resolve the post-default config, failing loud on a non-enum `attachImages`
 * before any tool call can run.
 * @param config - plugin configuration with schemastery defaults applied.
 * @returns the fully resolved configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  const attachImages = config.attachImages ?? 'auto'
  if (attachImages !== 'auto' && attachImages !== 'always' && attachImages !== 'never') {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`tool-luopan: attachImages must be 'auto', 'always', or 'never', got ${JSON.stringify(attachImages)}`)
  }
  const allowedScopePrefixes = config.allowedScopePrefixes ?? ['video']
  if (allowedScopePrefixes.some(prefix => prefix.trim() === '')) throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('tool-luopan: allowedScopePrefixes cannot contain empty prefixes')
  const defaultScopePrefix = config.defaultScopePrefix ?? 'video'
  if (allowedScopePrefixes.length > 0 && !allowedScopePrefixes.some(prefix => defaultScopePrefix.startsWith(prefix))) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('tool-luopan: defaultScopePrefix must be within allowedScopePrefixes')
  }
  return {
    allowedScopePrefixes,
    dbPath: config.dbPath ?? 'D:\\workspace\\claude\\code\\luopan\\data\\compass.db',
    defaultScopePrefix,
    runsLimit: config.runsLimit ?? 10,
    eventsLimit: config.eventsLimit ?? 50,
    boardLimit: config.boardLimit ?? 30,
    productLimit: config.productLimit ?? 5,
    productPoints: config.productPoints ?? 60,
    maxImages: config.maxImages ?? 24,
    maxImageBytes: config.maxImageBytes ?? 2_097_152,
    imageTimeoutMs: config.imageTimeoutMs ?? 15_000,
    attachImages,
    busyTimeoutMs: config.busyTimeoutMs ?? 10_000,
  }
}

/** `luopan_runs` output value. */
export interface LuopanRunsValue {
  /** `scope_key` prefix the rounds were read under. */
  scopePrefix: string
  /** Round summaries, newest first. */
  runs: LuopanRun[]
}

/** The image fields a result carries once the attachment budget has been spent. */
export interface LuopanImageResult {
  /** Product images durably stored for this result; empty when images were not requested or not available. */
  images: LuopanImageMeta[]
  /** Whether `render` also emits the images as model-visible image blocks. */
  imagesVisibleToModel: boolean
}

/** `luopan_events` output value. */
export interface LuopanEventsValue extends LuopanImageResult {
  /** Round the events belong to. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** `scope_key` prefix the events were read under. */
  scopePrefix: string
  /** Events returned, highest jump first. */
  events: LuopanEvent[]
  /** Events the round holds under the same filters, including the ones this page omitted. */
  total: number
}

/** `luopan_board` output value. */
export interface LuopanBoardValue extends LuopanImageResult {
  /** Round the boards belong to. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** `scope_key` prefix the boards were read under. */
  scopePrefix: string
  /** One entry per board that contributed a row, in `scope_key` order. */
  boards: LuopanBoardSlice[]
  /** Rows the slice holds across every board, including the ones this page omitted. */
  total: number
}

/** `luopan_product` output value. */
export interface LuopanProductValue {
  /** How the call named the products, echoed back for the text projection. */
  selector: string
  /** One trend per resolved product. */
  products: LuopanProductTrend[]
}

/** JSON schema fragment for one round summary. */
const RUN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    runId: { type: 'string', required: true },
    label: { type: 'string', required: true },
    events: { type: 'integer', required: true },
    scopeKeys: { type: 'array', items: { type: 'string' }, required: true },
  },
} as const

/** JSON schema fragment for one ranking event. */
const EVENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scopeKey: { type: 'string', required: true },
    eventType: { type: 'string', required: true },
    productId: { type: 'string', required: true },
    title: { type: 'string', required: true },
    shop: { type: 'string', required: true },
    url: { type: 'string', required: true },
    rankCurrent: { type: 'integer' },
    rankPrevious: { type: 'integer' },
    rankDelta: { type: 'integer' },
    payAmount: { type: 'string', required: true },
    price: { type: 'string', required: true },
    leafCategory: { type: 'string', required: true },
    categoryL3: { type: 'string', required: true },
    category: { type: 'string', required: true },
    industry: { type: 'string', required: true },
    image: { type: 'string', required: true },
  },
} as const

/** JSON schema fragment for the business bands every snapshot row carries. */
const METRIC_PROPERTIES = {
  priceRange: { type: 'string', required: true },
  payAmount: { type: 'string', required: true },
  clicks: { type: 'string', required: true },
  cardOrderCount: { type: 'string', required: true },
} as const

/** JSON schema fragment for one ranked board row. */
const BOARD_ROW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scopeKey: { type: 'string', required: true },
    rank: { type: 'integer', required: true },
    rankPrevious: { type: 'integer' },
    rankDelta: { type: 'integer' },
    change: { type: 'string', enum: [...RANK_CHANGES], required: true },
    productId: { type: 'string', required: true },
    title: { type: 'string', required: true },
    shop: { type: 'string', required: true },
    url: { type: 'string', required: true },
    image: { type: 'string', required: true },
    ...METRIC_PROPERTIES,
    leafCategory: { type: 'string', required: true },
    categoryL3: { type: 'string', required: true },
    category: { type: 'string', required: true },
    industry: { type: 'string', required: true },
  },
} as const

/** JSON schema fragment for one board's requested slice. */
const BOARD_SLICE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scopeKey: { type: 'string', required: true },
    size: { type: 'integer', required: true },
    maxRank: { type: 'integer', required: true },
    rows: { type: 'array', items: BOARD_ROW_SCHEMA, required: true },
  },
} as const

/* jscpd:ignore-start -- every tool that attaches images describes the same durable
   attachment metadata; each package owns its own output schema rather than sharing
   a fragment across two private packages that need not depend on each other. */
/** JSON schema fragment for one attached product image. */
const IMAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    attachmentId: { type: 'string', required: true },
    mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], required: true },
    bytes: { type: 'integer', required: true },
    width: { type: 'integer', required: true },
    height: { type: 'integer', required: true },
    name: { type: 'string', required: true },
    productId: { type: 'string', required: true },
  },
} as const
/* jscpd:ignore-end */

/** JSON Schema fragment for the image fields every image-carrying result emits. */
const IMAGE_RESULT_PROPERTIES = {
  images: { type: 'array', items: IMAGE_SCHEMA, required: true },
  imagesVisibleToModel: { type: 'boolean', required: true },
} as const

/** JSON schema fragments shared by event-feed and board-slice results. */
const IMAGE_RESULT_IDENTITY_PROPERTIES = {
  runId: { type: 'string', required: true },
  label: { type: 'string', required: true },
  scopePrefix: { type: 'string', required: true },
} as const

const IMAGE_RESULT_TOTAL_PROPERTIES = {
  total: { type: 'integer', required: true },
  ...IMAGE_RESULT_PROPERTIES,
} as const

/** JSON schema fragment for one product trend. */
const TREND_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    productId: { type: 'string', required: true },
    title: { type: 'string', required: true },
    points: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          runId: { type: 'string', required: true },
          label: { type: 'string', required: true },
          scopeKey: { type: 'string', required: true },
          rank: { type: 'integer', required: true },
          ...METRIC_PROPERTIES,
        },
      },
    },
    events: { type: 'array', items: EVENT_SCHEMA, required: true },
  },
} as const

/**
 * Validate one model-supplied row limit against the fixed result bound.
 * @param tool - tool name used in the failure message.
 * @param limit - the resolved limit, from the call or from configuration.
 * @param max - the largest value this tool accepts.
 * @returns the validated limit.
 */
function checkLimit(tool: string, limit: number, max: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > max) {
    throw /* plain-error: checkLimit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`${tool}: limit must be an integer between 1 and ${max}, got ${JSON.stringify(limit)}`)
  }
  return limit
}

/**
 * Resolve the rank slice one `luopan_board` call named.
 *
 * A tail and an absolute window are two different questions, and answering the
 * wrong one silently would be worse than refusing: a call that names both is
 * rejected rather than resolved by precedence.
 * @param args - the slice arguments the call supplied, any of them absent.
 * @returns the resolved slice.
 */
export function resolveBoardRange(args: { tail?: number; rankFrom?: number; rankTo?: number }): BoardRange {
  const { tail, rankFrom, rankTo } = args
  if (tail !== undefined) {
    if (rankFrom !== undefined || rankTo !== undefined) {
      throw /* plain-error: resolveBoardRange throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan_board: tail 与 rankFrom/rankTo 只能提供一种')
    }
    if (!Number.isInteger(tail) || tail < 1 || tail > MAX_ROWS) {
      throw /* plain-error: resolveBoardRange throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`luopan_board: tail must be an integer between 1 and ${MAX_ROWS}, got ${JSON.stringify(tail)}`)
    }
    return { kind: 'tail', tail }
  }
  for (const [name, value] of [['rankFrom', rankFrom], ['rankTo', rankTo]] as const) {
    if (value !== undefined && (!Number.isInteger(value) || value < 1)) {
      throw /* plain-error: resolveBoardRange throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`luopan_board: ${name} must be a positive integer, got ${JSON.stringify(value)}`)
    }
  }
  if (rankFrom !== undefined && rankTo !== undefined && rankFrom > rankTo) {
    throw /* plain-error: resolveBoardRange throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`luopan_board: rankFrom ${rankFrom} 大于 rankTo ${rankTo}`)
  }
  return {
    kind: 'range',
    ...rankFrom === undefined ? {} : { rankFrom },
    ...rankTo === undefined ? {} : { rankTo },
  }
}

/** Text blocks a result renders when it has nothing else to add. */
function textBlocks(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

/** Image metadata persisted on `tool/result.meta` by `presentationMeta`. */
interface ResultMeta {
  images?: LuopanImageMeta[]
}

/** One completed result as `presentResult` receives it. */
interface PresentedResult {
  content: ContentBlock[]
  meta?: unknown
}

/**
 * Content blocks for a completed tool card: the result text, then whatever
 * images the result stored, so the card shows them whether or not the model's
 * own route accepted image input.
 * @param result - the completed result the registry hands to `presentResult`.
 * @returns the card's content blocks.
 */
function cardContent(result: PresentedResult): ContentBlock[] {
  const images = (result.meta as ResultMeta | undefined)?.images ?? []
  const content: ContentBlock[] = result.content.filter(block => block.type === 'text')
  for (const image of images) content.push({ type: 'image', attachment: imageRef(image) })
  return content
}

/**
 * Emit a result's stored images as model-visible blocks after its text.
 * @param content - the text blocks the render already produced.
 * @param value - the image fields every image-carrying result carries.
 * @returns the same array, with image blocks appended when the route admits them.
 */
function appendVisibleImages(content: ContentBlock[], value: LuopanImageResult): ContentBlock[] {
  if (value.imagesVisibleToModel) {
    for (const image of value.images) content.push({ type: 'image', attachment: imageRef(image) })
  }
  return content
}

/**
 * Register `luopan_runs`, `luopan_events`, `luopan_board`, and `luopan_product` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry.
 * @param config - plugin configuration; schemastery has already applied every default.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = resolveConfig(config)
  let connection: DatabaseSync | undefined
  // The database is a machine-local file outside the sandbox root; opening it
  // on first use keeps plugin load (and the tool-schema harvest) independent
  // of the deployment machine.
  const database = (): DatabaseSync => (connection ??= openCompassDatabase(resolved.dbPath, resolved.busyTimeoutMs))
  ctx.effect(() => () => {
    connection?.close()
    connection = undefined
  }, 'tool-luopan: compass.db connection')

  const authorize = async (
    args: {
      reportId?: string
      scopePrefix?: string
      runId?: string
    },
    exec: ToolRunContext,
  ): Promise<{
    scopePrefix: string
    report?: AuthorizedLuopanReport
  }> => {
    let report: AuthorizedLuopanReport | undefined
    if (args.reportId !== undefined) {
      const access = ctx.get('luopanReportAccess')
      if (access === undefined || exec.agent === undefined) throw /* plain-error: authorize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan: report not found')
      report = await access.resolve(exec.agent.session.id, args.reportId)
      if (report.runIds.length === 0) throw /* plain-error: authorize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan: report has no collection rounds')
      if (args.runId !== undefined && !report.runIds.includes(args.runId)) throw /* plain-error: authorize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan: round is outside this report')
    }
    const scopePrefix = args.scopePrefix ?? report?.scopePrefixes[0] ?? resolved.defaultScopePrefix
    if (!resolved.allowedScopePrefixes.some(prefix => scopePrefix.startsWith(prefix))
      || (report !== undefined && !report.scopePrefixes.some(prefix => scopePrefix.startsWith(prefix)))) {
      throw /* plain-error: authorize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan: scope is not authorized')
    }
    return { scopePrefix, ...report === undefined ? {} : { report } }
  }

  /**
   * Spend the image budget on the rows one result carries and decide whether
   * the stored pictures also reach the model. Shared by the two tools that
   * attach images so a board and an event feed spend the same budget the same
   * way; both take their candidates in result order, so the rows the caller
   * asked for are the rows that get pictures. The card stores the pictures
   * unless attaching is `never`; `withImages` only gates model-visible blocks.
   */
  const resolveImages = async (
    rows: readonly ImageSource[],
    withImages: boolean,
    exec: ToolRunContext,
  ): Promise<LuopanImageResult> => {
    const budget: ImageBudget = {
      maxImages: resolved.maxImages,
      maxImageBytes: resolved.maxImageBytes,
      imageTimeoutMs: resolved.imageTimeoutMs,
    }
    const images = resolved.attachImages !== 'never'
      ? await attachProductImages(ctx, selectImageCandidates(rows, budget), budget, exec.signal)
      : []
    const imagesVisibleToModel = images.length > 0
      && withImages
      && (resolved.attachImages === 'always' || await routeAcceptsImages(ctx, exec))
    return { images, imagesVisibleToModel }
  }

  ctx.tools.register(defineTool({
    name: 'luopan_runs',
    description: '列出罗盘监控已采集的榜单轮次（最新在前），每轮给出北京时间、异动条数和覆盖的榜单。'
      + '用户问「最近采了几轮」「最新一轮是什么时候」「有哪些榜单」时调用。'
      + '拿到 run_id 后可以传给 luopan_events 看那一轮的具体异动。',
    parameters: {
      reportId: { type: 'string', description: 'Published report number in the current task. Pins queries to that report; use the number quoted in the user request.' },
      scopePrefix: {
        type: 'string',
        description: 'Optional scope_key prefix, e.g. `video_order` (overall boards), `video_acc` (apparel-accessory leaf boards), or `card_order` (the retired product-card boards). Defaults to the configured prefix.',
      },
      limit: { type: 'integer', description: 'Optional number of rounds to return, newest first.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          scopePrefix: { type: 'string', required: true },
          runs: { type: 'array', items: RUN_SCHEMA, required: true },
        },
      },
      render: (_args, value) => textBlocks(formatRuns(value.runs, value.scopePrefix)),
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: '罗盘采集轮次', kind: 'other', rawInput: args.scopePrefix ?? resolved.defaultScopePrefix }),
    presentResult: () => ({ card: 'generic', title: '罗盘采集轮次' }),
    async execute(args, exec: ToolRunContext): Promise<LuopanRunsValue> {
      const { scopePrefix, report } = await authorize(args, exec)
      const limit = checkLimit('luopan_runs', args.limit ?? resolved.runsLimit, MAX_ROWS)
      if (report === undefined) return { scopePrefix, runs: listRuns(database(), { scopePrefix, limit }) }
      const db = database()
      const runs = [...report.runIds].sort().reverse().slice(0, limit).map(runId => ({
        runId, label: roundLabel(runId),
        events: countReportBatchEvents(db, { batchId: report.batchId, scopePrefix, runId, sort: 'delta', offset: 0, limit }),
        scopeKeys: listReportBoardScopes(db, [runId], [scopePrefix]),
      }))
      return { scopePrefix, runs }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'luopan_events',
    description: '看一轮罗盘榜单的异动明细：新进 TOP200 和排名上升 50/100/150+ 的商品，'
      + '带标题、店铺、类目、当前与上轮排名、升幅、支付金额、价格和商品链接。'
      + '不传 runId 就看该榜最新一轮。排名数字越小越好，升幅为正表示排名上升。'
      + '每行给出本轮名次、上轮名次和升幅。卡片默认挂靠前商品主图；'
      + 'withImages=true 才把那些图喂给模型（张数与体积有上限，超限的图会跳过）。'
      + '返回后把榜单整理成清单输出给用户。',
    parameters: {
      reportId: { type: 'string', description: 'Published report number in the current task. Pins queries to that report; use the number quoted in the user request.' },
      runId: { type: 'string', description: 'Optional round id from `luopan_runs`. Omit to read the newest round under the scope prefix.' },
      scopePrefix: { type: 'string', description: 'Optional scope_key prefix restricting the boards read. Defaults to the configured prefix.' },
      category: { type: 'string', description: 'Optional category substring matched against the first-level, second-level, third-level, and leaf category names.' },
      eventType: { type: 'string', enum: [...EVENT_TYPES], description: 'Optional exact event type.' },
      limit: { type: 'integer', description: 'Optional number of events to return, highest jump first.' },
      withImages: { type: 'boolean', description: 'Also send the card images to the model. Off by default because each image costs context; the conversation card still shows them.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ...IMAGE_RESULT_IDENTITY_PROPERTIES,
          events: { type: 'array', items: EVENT_SCHEMA, required: true },
          ...IMAGE_RESULT_TOTAL_PROPERTIES,
        },
      },
      render: (args, value) => appendVisibleImages(textBlocks(formatEvents({
        runId: value.runId,
        label: value.label,
        scopePrefix: value.scopePrefix,
        ...args.category === undefined ? {} : { category: args.category },
        ...args.eventType === undefined ? {} : { eventType: args.eventType },
        events: value.events,
        total: value.total,
        imageProductIds: value.images.map(image => image.productId),
        imagesVisibleToModel: value.imagesVisibleToModel,
      })), value),
      presentationMeta: (_args, value) => eventsPresentationMeta(
        value.runId, value.label, value.scopePrefix, value.events, value.images,
      ),
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: '罗盘榜单异动', kind: 'other', rawInput: args.runId ?? '最新一轮' }),
    presentResult: (_args, result) => ({ card: 'generic', title: '罗盘榜单异动', content: cardContent(result) }),
    async execute(args, exec: ToolRunContext): Promise<LuopanEventsValue> {
      const { scopePrefix, report } = await authorize(args, exec)
      const limit = checkLimit('luopan_events', args.limit ?? resolved.eventsLimit, MAX_ROWS)
      const db = database()
      const runId = args.runId ?? (report === undefined ? latestRunId(db, scopePrefix) : report.runIds.at(-1))
      if (runId === undefined) {
        throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`luopan_events: scope 前缀 ${scopePrefix} 下没有任何采集轮次；先用 luopan_runs 确认有哪些榜单和轮次`)
      }
      const filter = {
        runId,
        scopePrefix,
        ...args.category === undefined ? {} : { category: args.category },
        ...args.eventType === undefined ? {} : { eventType: args.eventType },
      }
      const reportArgs = {
        ...args.runId === undefined ? {} : { runId: args.runId },
        ...args.category === undefined ? {} : { category: args.category },
        ...args.eventType === undefined ? {} : { eventType: args.eventType },
      }
      const frozen = report === undefined ? undefined : {
        batchId: report.batchId, scopePrefix, sort: 'delta' as const, offset: 0, limit,
        ...reportArgs,
      }
      const events = frozen === undefined ? listEvents(db, { ...filter, limit }) : listReportBatchEvents(db, frozen)
      const total = frozen === undefined ? countEvents(db, filter) : countReportBatchEvents(db, frozen)
      const attached = await resolveImages(events, args.withImages === true, exec)
      return { runId, label: report === undefined ? roundLabel(runId) : report.runIds.map(roundLabel).join(' / '), scopePrefix, events, total, ...attached }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'luopan_board',
    description: '读一轮罗盘榜单的名次段：按名次列出榜上的商品，带标题、店铺、类目、价格区间、支付金额、点击和商品卡订单数。'
      + 'luopan_events 只给「动了的」商品，问「完整榜单」「第几名是谁」「榜尾几个」必须用这个工具。'
      + '不传 runId 就读该榜最新一轮；用 category 定位榜单（如「防晒口罩」）。'
      + '要榜尾传 tail（tail=2 就是最后 2 名），要固定名次段传 rankFrom/rankTo，两者只能选一种。'
      + '各榜大小不一定是 200、名次也可能不连续，所以「第 199 名」不等于榜尾——'
      + '返回里每个榜的 size（本轮名次数）和 maxRank（最高名次）才是准的，别自己推算。'
      + '每行给出本轮名次、上轮名次和升幅（没动的也在，升幅为 0）。'
      + '卡片默认挂返回行的商品主图；withImages=true 才把那些图喂给模型'
      + '（张数与体积有上限，超限的图会跳过）。',
    parameters: {
      reportId: { type: 'string', description: 'Published report number in the current task. Pins queries to that report; use the number quoted in the user request.' },
      runId: { type: 'string', description: 'Optional round id from `luopan_runs`. Omit to read the newest round that captured a board under the scope prefix.' },
      scopePrefix: { type: 'string', description: 'Optional scope_key prefix restricting the boards read. Defaults to the configured prefix.' },
      category: { type: 'string', description: 'Optional category substring matched against the scope_key itself and the four category-name columns, e.g. `防晒口罩`.' },
      rankFrom: { type: 'integer', description: 'Optional first rank to return, inclusive. Mutually exclusive with `tail`.' },
      rankTo: { type: 'integer', description: 'Optional last rank to return, inclusive. Mutually exclusive with `tail`.' },
      tail: { type: 'integer', description: 'Optional number of rows to take from the end of each board in rank order. Mutually exclusive with `rankFrom`/`rankTo`.' },
      limit: { type: 'integer', description: 'Optional number of rows to return across every matching board.' },
      withImages: { type: 'boolean', description: 'Also send the card images to the model. Off by default because each image costs context; the conversation card still shows them.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ...IMAGE_RESULT_IDENTITY_PROPERTIES,
          boards: { type: 'array', items: BOARD_SLICE_SCHEMA, required: true },
          ...IMAGE_RESULT_TOTAL_PROPERTIES,
        },
      },
      render: (args, value) => appendVisibleImages(textBlocks(formatBoard({
        runId: value.runId,
        label: value.label,
        scopePrefix: value.scopePrefix,
        ...args.category === undefined ? {} : { category: args.category },
        range: resolveBoardRange(args),
        boards: value.boards,
        total: value.total,
        imageProductIds: value.images.map(image => image.productId),
        imagesVisibleToModel: value.imagesVisibleToModel,
      })), value),
      presentationMeta: (_args, value) => boardPresentationMeta(
        value.runId,
        value.label,
        value.scopePrefix,
        value.boards.flatMap(slice => slice.rows),
        value.images,
      ),
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: '罗盘榜单名次', kind: 'other', rawInput: args.category ?? args.runId ?? '最新一轮' }),
    presentResult: (_args, result) => ({ card: 'generic', title: '罗盘榜单名次', content: cardContent(result) }),
    async execute(args, exec: ToolRunContext): Promise<LuopanBoardValue> {
      const { scopePrefix, report } = await authorize(args, exec)
      const limit = checkLimit('luopan_board', args.limit ?? resolved.boardLimit, MAX_ROWS)
      const range = resolveBoardRange(args)
      const db = database()
      const runId = args.runId ?? (report === undefined ? latestSnapshotRunId(db, scopePrefix) : report.runIds.at(-1))
      if (runId === undefined) {
        throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`luopan_board: scope 前缀 ${scopePrefix} 下没有任何榜单快照；先用 luopan_runs 确认有哪些榜单和轮次`)
      }
      const query = {
        runId,
        scopePrefix,
        range,
        limit,
        ...args.category === undefined ? {} : { category: args.category },
      }
      const boards = readBoards(db, query)
      const total = countBoardRows(db, query)
      const rows = boards.flatMap(slice => slice.rows)
      const attached = await resolveImages(rows, args.withImages === true, exec)
      return { runId, label: roundLabel(runId), scopePrefix, boards, total, ...attached }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'luopan_product',
    description: '跟踪单个商品在罗盘快照里的历次排名走势，以及它触发过的异动事件。'
      + '用户问「这个商品这两个月排名怎么走的」「这款反复上榜吗」时调用。'
      + '知道商品 ID 就传 productId，只知道名字就传 title 做模糊匹配（两者必须且只能给一个）。'
      + '快照表没有商品维度索引，一次调用大约要一秒，属正常。',
    parameters: {
      reportId: { type: 'string', description: 'Published report number in the current task. Pins queries to that report; use the number quoted in the user request.' },
      scopePrefix: { type: 'string', description: 'Optional authorized scope prefix; defaults to this report or deployment scope.' },
      productId: { type: 'string', description: 'Exact Douyin product id. Mutually exclusive with `title`.' },
      title: { type: 'string', description: 'Title substring resolved to the most-observed matching products. Mutually exclusive with `productId`.' },
      limit: { type: 'integer', description: 'Optional number of products a title match may resolve to.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          selector: { type: 'string', required: true },
          products: { type: 'array', items: TREND_SCHEMA, required: true },
        },
      },
      render: (_args, value) => textBlocks(formatProducts(value.products, value.selector)),
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: '罗盘商品走势', kind: 'other', rawInput: args.productId ?? args.title }),
    presentResult: () => ({ card: 'generic', title: '罗盘商品走势' }),
    async execute(args, exec: ToolRunContext): Promise<LuopanProductValue> {
      const { scopePrefix, report } = await authorize(args, exec)
      const { productId, title } = args
      let selector: ProductSelector
      if (productId !== undefined) {
        if (title !== undefined) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan_product: productId 与 title 只能提供一个')
        selector = { kind: 'id', productId }
      } else if (title !== undefined) {
        selector = { kind: 'title', title }
      } else {
        throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan_product: 必须提供 productId 或 title 其中一个')
      }
      const limit = checkLimit('luopan_product', args.limit ?? resolved.productLimit, MAX_PRODUCTS)
      const throughRunId = report === undefined ? undefined : [...report.runIds].sort().at(-1)
      const products = findProductTrends(database(), {
        selector,
        limit,
        maxPoints: resolved.productPoints,
        scopePrefixes: [scopePrefix],
        ...(throughRunId === undefined ? {} : { throughRunId }),
      })
      const label = selector.kind === 'id' ? `productId=${selector.productId}` : `title 含「${selector.title}」`
      return Promise.resolve({ selector: label, products })
    },
  }))
}
