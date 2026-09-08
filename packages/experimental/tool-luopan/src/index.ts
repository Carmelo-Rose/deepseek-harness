/**
 * Three model-facing tools reading the external luopan rank-monitor database:
 * `luopan_runs` lists collection rounds, `luopan_events` shows one round's
 * board of new entries and rank climbs, and `luopan_product` follows one
 * product's rank across rounds.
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
import {
  EVENT_TYPES,
  countEvents,
  findProductTrends,
  latestRunId,
  listEvents,
  listRuns,
  openCompassDatabase,
  roundLabel,
} from './db.ts'
import type { LuopanEvent, LuopanProductTrend, LuopanRun, ProductSelector } from './db.ts'
import { attachProductImages, imageRef, routeAcceptsImages, selectImageCandidates } from './images.ts'
import type { ImageBudget, LuopanImageMeta } from './images.ts'
import { formatEvents, formatProducts, formatRuns } from './format.ts'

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
  /** Rounds `luopan_runs` returns when the call names no limit. */
  runsLimit?: number
  /** Events `luopan_events` returns when the call names no limit. */
  eventsLimit?: number
  /** Products `luopan_product` resolves from a title match when the call names no limit. */
  productLimit?: number
  /** Rank observations `luopan_product` keeps per product; the newest are kept. */
  productPoints?: number
  /** Product images one `luopan_events` call may attach. */
  maxImages?: number
  /** Largest product image accepted, in bytes; the CDN URL states the size before any request. */
  maxImageBytes?: number
  /** Per-image download deadline in milliseconds. */
  imageTimeoutMs?: number
  /**
   * Whether attached product images reach the model: `auto` gates on the calling route declaring
   * image input, `always` forces them, `never` skips downloading and attaching entirely.
   */
  attachImages?: string
  /** How long one statement waits for the collector's write lock, in milliseconds. */
  busyTimeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  dbPath: z.string().default('D:\\workspace\\claude\\code\\luopan\\data\\compass.db').description("Absolute path of the luopan collector's compass.db."),
  defaultScopePrefix: z.string().default('video').description('scope_key prefix used when a call names none (video excludes the retired card_order_* boards).'),
  runsLimit: z.number().default(10).description('Rounds luopan_runs returns when the call names no limit.'),
  eventsLimit: z.number().default(50).description('Events luopan_events returns when the call names no limit.'),
  productLimit: z.number().default(5).description('Products luopan_product resolves from a title match when the call names no limit.'),
  productPoints: z.number().default(60).description('Rank observations luopan_product keeps per product (newest kept).'),
  maxImages: z.number().default(6).description('Product images one luopan_events call may attach.'),
  maxImageBytes: z.number().default(2_097_152).description('Largest product image accepted in bytes, judged from the CDN URL before downloading.'),
  imageTimeoutMs: z.number().default(15_000).description('Per-image download deadline in milliseconds.'),
  attachImages: z.string().default('auto').description('auto | always | never: whether attached product images reach the model (auto checks the calling route for image input).'),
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
    throw new Error(`tool-luopan: attachImages must be 'auto', 'always', or 'never', got ${JSON.stringify(attachImages)}`)
  }
  return {
    dbPath: config.dbPath ?? 'D:\\workspace\\claude\\code\\luopan\\data\\compass.db',
    defaultScopePrefix: config.defaultScopePrefix ?? 'video',
    runsLimit: config.runsLimit ?? 10,
    eventsLimit: config.eventsLimit ?? 50,
    productLimit: config.productLimit ?? 5,
    productPoints: config.productPoints ?? 60,
    maxImages: config.maxImages ?? 6,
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

/** `luopan_events` output value. */
export interface LuopanEventsValue {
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
  /** Product images durably stored for this result; empty when images were not requested or not available. */
  images: LuopanImageMeta[]
  /** Whether `render` also emits the images as model-visible image blocks. */
  imagesVisibleToModel: boolean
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
    throw new Error(`${tool}: limit must be an integer between 1 and ${max}, got ${JSON.stringify(limit)}`)
  }
  return limit
}

/** Text blocks a result renders when it has nothing else to add. */
function textBlocks(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

/** Image metadata persisted on `tool/result.meta` by `presentationMeta`. */
interface ResultMeta {
  images?: LuopanImageMeta[]
}

/**
 * Register `luopan_runs`, `luopan_events`, and `luopan_product` into `ctx.tools`.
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

  ctx.tools.register(defineTool({
    name: 'luopan_runs',
    description: '列出罗盘监控已采集的榜单轮次（最新在前），每轮给出北京时间、异动条数和覆盖的榜单。'
      + '用户问「最近采了几轮」「最新一轮是什么时候」「有哪些榜单」时调用。'
      + '拿到 run_id 后可以传给 luopan_events 看那一轮的具体异动。',
    parameters: {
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
    execute(args): Promise<LuopanRunsValue> {
      const scopePrefix = args.scopePrefix ?? resolved.defaultScopePrefix
      const limit = checkLimit('luopan_runs', args.limit ?? resolved.runsLimit, MAX_ROWS)
      return Promise.resolve({ scopePrefix, runs: listRuns(database(), { scopePrefix, limit }) })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'luopan_events',
    description: '看一轮罗盘榜单的异动明细：新进 TOP200 和排名上升 50/100/150+ 的商品，'
      + '带标题、店铺、类目、当前与上轮排名、升幅、支付金额、价格和商品链接。'
      + '不传 runId 就看该榜最新一轮。排名数字越小越好，升幅为正表示排名上升。'
      + 'withImages=true 会额外把前几个商品的主图作为图片附件带回来（张数与体积有上限，超限的图会跳过）。'
      + '返回后把榜单整理成清单输出给用户。',
    parameters: {
      runId: { type: 'string', description: 'Optional round id from `luopan_runs`. Omit to read the newest round under the scope prefix.' },
      scopePrefix: { type: 'string', description: 'Optional scope_key prefix restricting the boards read. Defaults to the configured prefix.' },
      category: { type: 'string', description: 'Optional category substring matched against the first-level, second-level, third-level, and leaf category names.' },
      eventType: { type: 'string', enum: [...EVENT_TYPES], description: 'Optional exact event type.' },
      limit: { type: 'integer', description: 'Optional number of events to return, highest jump first.' },
      withImages: { type: 'boolean', description: 'Attach the leading products main images. Off by default because each image costs context.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          runId: { type: 'string', required: true },
          label: { type: 'string', required: true },
          scopePrefix: { type: 'string', required: true },
          events: { type: 'array', items: EVENT_SCHEMA, required: true },
          total: { type: 'integer', required: true },
          images: { type: 'array', items: IMAGE_SCHEMA, required: true },
          imagesVisibleToModel: { type: 'boolean', required: true },
        },
      },
      render: (args, value) => {
        const blocks = textBlocks(formatEvents({
          runId: value.runId,
          label: value.label,
          scopePrefix: value.scopePrefix,
          ...args.category === undefined ? {} : { category: args.category },
          ...args.eventType === undefined ? {} : { eventType: args.eventType },
          events: value.events,
          total: value.total,
          imageProductIds: value.images.map(image => image.productId),
          imagesVisibleToModel: value.imagesVisibleToModel,
        }))
        if (value.imagesVisibleToModel) {
          for (const image of value.images) blocks.push({ type: 'image', attachment: imageRef(image) })
        }
        return blocks
      },
      presentationMeta: (_args, value) => ({ images: value.images }),
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: '罗盘榜单异动', kind: 'other', rawInput: args.runId ?? '最新一轮' }),
    presentResult: (_args, result) => {
      const images = (result.meta as ResultMeta | undefined)?.images ?? []
      const content: ContentBlock[] = result.content.filter(block => block.type === 'text')
      for (const image of images) content.push({ type: 'image', attachment: imageRef(image) })
      return { card: 'generic', title: '罗盘榜单异动', content }
    },
    async execute(args, exec: ToolRunContext): Promise<LuopanEventsValue> {
      const scopePrefix = args.scopePrefix ?? resolved.defaultScopePrefix
      const limit = checkLimit('luopan_events', args.limit ?? resolved.eventsLimit, MAX_ROWS)
      const db = database()
      const runId = args.runId ?? latestRunId(db, scopePrefix)
      if (runId === undefined) {
        throw new Error(`luopan_events: scope 前缀 ${scopePrefix} 下没有任何采集轮次；先用 luopan_runs 确认有哪些榜单和轮次`)
      }
      const filter = {
        runId,
        scopePrefix,
        ...args.category === undefined ? {} : { category: args.category },
        ...args.eventType === undefined ? {} : { eventType: args.eventType },
      }
      const events = listEvents(db, { ...filter, limit })
      const total = countEvents(db, filter)
      const budget: ImageBudget = {
        maxImages: resolved.maxImages,
        maxImageBytes: resolved.maxImageBytes,
        imageTimeoutMs: resolved.imageTimeoutMs,
      }
      const wantImages = args.withImages === true && resolved.attachImages !== 'never'
      const images = wantImages
        ? await attachProductImages(ctx, selectImageCandidates(events, budget), budget, exec.signal)
        : []
      const visible = images.length > 0
        && (resolved.attachImages === 'always' || await routeAcceptsImages(ctx, exec))
      return { runId, label: roundLabel(runId), scopePrefix, events, total, images, imagesVisibleToModel: visible }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'luopan_product',
    description: '跟踪单个商品在罗盘快照里的历次排名走势，以及它触发过的异动事件。'
      + '用户问「这个商品这两个月排名怎么走的」「这款反复上榜吗」时调用。'
      + '知道商品 ID 就传 productId，只知道名字就传 title 做模糊匹配（两者必须且只能给一个）。'
      + '快照表没有商品维度索引，一次调用大约要一秒，属正常。',
    parameters: {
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
    execute(args): Promise<LuopanProductValue> {
      const { productId, title } = args
      let selector: ProductSelector
      if (productId !== undefined) {
        if (title !== undefined) throw new Error('luopan_product: productId 与 title 只能提供一个')
        selector = { kind: 'id', productId }
      } else if (title !== undefined) {
        selector = { kind: 'title', title }
      } else {
        throw new Error('luopan_product: 必须提供 productId 或 title 其中一个')
      }
      const limit = checkLimit('luopan_product', args.limit ?? resolved.productLimit, MAX_PRODUCTS)
      const products = findProductTrends(database(), { selector, limit, maxPoints: resolved.productPoints })
      const label = selector.kind === 'id' ? `productId=${selector.productId}` : `title 含「${selector.title}」`
      return Promise.resolve({ selector: label, products })
    },
  }))
}
