/** Host entry for the browser-owned report UI. */
import type { Context } from '@deepseek-ai/cordis'

/** Cordis plugin name. */
export const name = 'ui-luopan-report'
/** No Host services are required. */
export const inject: readonly string[] = []
/** Register no Host behavior; report data belongs to luopan-report.
 * @param _ctx - plugin context.
 */
export function apply(_ctx: Context): void {}
