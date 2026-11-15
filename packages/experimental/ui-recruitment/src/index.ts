/**
 * Host placeholder for the browser-owned recruitment matching composer chip and leaderboard cards.
 * @module @deepseek-ai/dsh-ui-recruitment
 */

import type { Context } from '@deepseek-ai/cordis'

/** Cordis plugin name. */
export const name = 'ui-recruitment'

/** Host half has no service dependencies. */
export const inject: readonly string[] = []

/**
 * Keep the Host entry side-effect-free; the browser `./client` entry registers UI slots.
 * @param _ctx - Host Cordis context.
 */
export function apply(_ctx: Context): void {}
