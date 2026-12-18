/**
 * Session-log contract of the luopan report host plugin: the
 * `luopan/report-published` event payload and the folded per-Session delivery
 * index used for idempotent republishes.
 *
 * The event deliberately carries only the frozen batch's coordinates and
 * summary statistics. Full product rows never enter the Session log; readers
 * join them out of the collector's `compass.db` through the batch's frozen
 * event ids (`report_delivery_event`), which keeps the log small and the
 * database the single source of row content.
 * @module @deepseek-ai/dsh-experimental-luopan-report/types
 */

/** Payload of the `luopan/report-published` Session event. */
export interface LuopanReportPublished {
  /** Collector-computed frozen batch digest; the idempotency key of a delivery. */
  batchId: string
  /** Card sequence inside the daily Session, counting from "1". */
  reportId: string
  /** Delivery lane, e.g. `main`（大盘）or `acc`（服配）. */
  lane: string
  /** Lane rendered for humans, e.g. 大盘 or 服配. */
  laneLabel: string
  /** Beijing calendar date owning the daily Session, `YYYY-MM-DD`. */
  date: string
  /** Beijing-time ISO instant at which the collector froze this batch. */
  executedAt: string
  /** Collection rounds the batch covers; more than one means a midnight backlog merge. */
  runIds: string[]
  /** Ranking events the batch froze. */
  eventCount: number
  /** Secondary categories collected successfully. */
  categoriesCollected: number
  /** Categories whose collection failed or errored. */
  failedCount: number
  /** Categories that captured a first baseline. */
  baselineCount: number
  /** Categories with no movement. */
  noEventCount: number
  /** First-level category name → event count. */
  l1Counts: Record<string, number>
  /** Whether the batch merged events frozen in earlier rounds (midnight backlog). */
  includesBacklog: boolean
  /** compass.db scope prefixes the gateway pinned to this lane. */
  scopePrefixes: string[]
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * One luopan report card published into a daily report Session without a
     * model run. Also drives Session-list recency (see
     * `packages/api/session-controller/src/list.ts`), the same way
     * `image2/job-start` does for model-free generation jobs.
     */
    'luopan/report-published': LuopanReportPublished
    /**
     * One recommendation card (a frozen `picks.db` batch) published into the
     * daily `推荐` Session without a model run. Drives Session-list recency the
     * same way `luopan/report-published` does.
     */
    'luopan/picks-published': LuopanPicksPublished
  }
}

/** One entry of {@link LuopanReportState}. */
export interface LuopanReportRef {
  /** Authorized board prefixes recorded at publication. */
  scopePrefixes: string[]
  /** Frozen batch digest. */
  batchId: string
  /** Card sequence assigned to that batch. */
  reportId: string
}

/**
 * Folded delivery index of one daily Session: which batches already hold a
 * card, in append order. `reports.length + 1` is the next `reportId`, and a
 * repeated `batchId` finds its original coordinates here — this projection is
 * what makes republishing idempotent across process restarts.
 */
export interface LuopanReportState {
  /** Published cards in append order. */
  reports: LuopanReportRef[]
}

/**
 * Payload of the `luopan/picks-published` Session event. Like the report
 * card, it carries the batch's coordinates and counts only; the pick rows stay
 * in `picks.db` and are read through the card-data route.
 */
export interface LuopanPicksPublished {
  /** Importer-computed batch digest; the idempotency key of a delivery. */
  batchId: string
  /** Card sequence inside the daily Session, counting from "1". */
  pickId: string
  /** Category the sheet covers, e.g. 围巾. */
  category: string
  /** Where the picks came from, e.g. `grok`. */
  source: string
  /** Beijing calendar date owning the daily Session, `YYYY-MM-DD`. */
  date: string
  /** Beijing-time ISO instant of the import. */
  importedAt: string
  /** Ranking window the sheet states, e.g. `11/15~11/21（近 7 天）`; empty when none. */
  dataWindow: string
  /** Rows in the batch. */
  total: number
  /** Verdict (推荐 / 候补 / 预备 / 不跑 / …) → row count. */
  counts: Record<string, number>
  /** 1 for the first card of this category today; higher values are updated sheets. */
  revision: number
}

/**
 * Folded pick-card index of one daily Session, in append order. A repeated
 * `batchId` finds its original card here, and `picks.length + 1` is the next
 * `pickId`; the card-data route authorizes `sessionId + pickId` against it.
 */
export interface LuopanPicksState {
  picks: Array<LuopanPicksPublished & { publishedAt: string }>
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Published Luopan report card. */
    'plugin:luopan-report/report-published': LuopanReportPublished
    /** Published Luopan picks card. */
    'plugin:luopan-report/picks-published': LuopanPicksPublished
  }
}
