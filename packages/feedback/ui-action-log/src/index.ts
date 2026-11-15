/**
 * Host plugin that appends catalogued interface clicks to `storages/ui_actions.jsonl`.
 * The browser calls `record`; this process only appends. Clicks are not Session events
 * and are not sent to the model.
 * @module @deepseek-ai/dsh-ui-action-log
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { appendUiActionLine } from './append.ts'
import { acceptUiAction, loadUiActionCatalog, type UiActionCatalog } from './line.ts'
import type { UiActionRecordRequest } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Append-only log of catalogued interface clicks for this harness home. */
    uiActionLog: UiActionLog
  }
}

/** Relative log path under the harness home. The admin console reads this file. */
const UI_ACTION_LOG_FILE = 'ui_actions.jsonl'

/**
 * Append one catalogued click, or drop it.
 * The returned promise resolves after the attempt, including a drop or a failed write.
 */
export class UiActionLog extends TypertRemoteService {
  private readonly catalog: UiActionCatalog
  private readonly path: string
  private tail: Promise<void> = Promise.resolve()
  private accepting = true

  /**
   * Load the committed catalog and resolve the log path.
   * @param ctx - Host context. The log uses this process's harness home.
   * @throws When `ui-action-catalog.json` beside this package is missing or invalid.
   */
  constructor(ctx: Context) {
    super(ctx, 'uiActionLog')
    const catalogPath = fileURLToPath(new URL('../ui-action-catalog.json', import.meta.url))
    this.catalog = loadUiActionCatalog(readFileSync(catalogPath, 'utf8'))
    this.path = dshHomePath('storages', UI_ACTION_LOG_FILE)
  }

  protected [Service.init](): void {
    this.ctx.effect(() => async () => {
      this.accepting = false
      await this.tail
    }, 'ui-action-log.drain')
  }

  /**
   * Validate one browser request and append it when the catalog allows the pair.
   * Unknown pairs, illegal fields, and overlong lines are not written.
   * A filesystem failure is logged at debug and does not reject.
   * @param request - Plugin id, action id, optional target, and optional event time.
   * @returns Resolves when the attempt has finished.
   */
  @Remote('record')
  async record(request: UiActionRecordRequest): Promise<void> {
    if (!this.accepting) return
    const line = acceptUiAction(request, this.catalog, Date.now())
    if (line === undefined) return
    const settled = this.tail = this.tail.then(() => appendUiActionLine(this.path, line)).then(() => undefined, (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      this.ctx.logger.debug(`ui-action-log: append failed: ${message}`)
    })
    await settled
  }
}

export default UiActionLog
