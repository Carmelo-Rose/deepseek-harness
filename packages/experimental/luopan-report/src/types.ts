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

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Per-Session batch → reportId index; host-only, never sent to clients. */
    luopanReports: LuopanReportState
  }
}
