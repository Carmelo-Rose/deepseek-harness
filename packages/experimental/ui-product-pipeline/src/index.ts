/**
 * Node-half placeholder for the experimental product-pipeline Web entry.
 * The browser client owns all visible behavior.
 * @module @deepseek-ai/dsh-experimental-ui-product-pipeline
 */

import type { Context } from '@deepseek-ai/cordis'

/** No Host contribution: this package only contributes browser UI entries. */
export const name = 'experimental-ui-product-pipeline'

/** No Host contribution: the overlay mounts this package only in the Web client. */
export const inject: readonly string[] = []

/**
 * Keep the Host half empty while the browser half mounts the Remote and slots.
 * @param _ctx - Host context supplied by Cordis.
 */
export function apply(_ctx: Context): void {}
