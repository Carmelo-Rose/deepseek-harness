/** Host entry for the browser-only script-cut controls. */
import type { Context } from '@deepseek-ai/cordis'
export { Config } from './config.ts'
/** Cordis plugin name. */
export const name = 'ui-script-cut'
/** No Host services are consumed. */
export const inject: readonly string[] = []
/**
 * Keep Host behavior in the task runtime.
 * @param _ctx - Host context.
 */
export function apply(_ctx: Context): void {}
