/** Host placeholder for the browser-owned Dewu sourcing entry. */
import type { Context } from '@deepseek-ai/cordis'

/** Cordis plugin name. */
export const name = 'ui-dewu-sourcing'
/** The Host half has no service dependencies. */
export const inject: readonly string[] = []
/** Keep the Host half empty; the browser entry owns the visible behavior. */
export function apply(_ctx: Context): void {}

