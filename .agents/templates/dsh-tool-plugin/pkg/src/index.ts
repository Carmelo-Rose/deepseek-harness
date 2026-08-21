/**
 * Model-facing `__TOOL__` tool: <one-line description of what the tool does>.
 * Stateless — nothing is appended to the session log beyond the tool-call
 * event the registry owns. Named exports preserve loader injection metadata.
 * @module @deepseek-ai/dsh-tool-__PKG__
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = '__PLUGIN__'
/** Services this plugin requires before it can register the tool. */
export const inject = ['tools']

/**
 * Plugin config for the `__TOOL__` tool. Empty for a tool that needs no
 * configuration. A tool that calls an external service copies the
 * `baseUrl` / `apiKeyEnv` / `model` / `timeoutMs` fields (with defaults) from
 * `packages/media/tool-image-to-prompt/src/index.ts`; do not invent a fake
 * default business field.
 */
export interface Config {}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({})

/**
 * Register `__TOOL__` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry.
 * @param config - plugin configuration; schemastery has already applied every default.
 */
export function apply(ctx: Context, _config: Config): void {
  ctx.tools.register(defineTool({
    name: '__TOOL__',
    description: '<One-line, model-visible description of what __TOOL__ does and when to call it.>',
    parameters: {
      // Add each argument here; set `required: true` on mandatory fields.
    },
    output: {
      // Replace this placeholder with a canonical JSON schema and its render.
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(_args, _exec) {
      // Replace this stub with the real business logic (see
      // docs/cookbook/adding-a-tool.md for the execute() contract, including
      // honoring `_exec.signal` for cancellable work). Returning is success;
      // a throw marks the call isError. Never ship a "not implemented" error.
      throw new Error('__TOOL__: tool body is a copy-source stub; implement it before shipping')
    },
  }))
}