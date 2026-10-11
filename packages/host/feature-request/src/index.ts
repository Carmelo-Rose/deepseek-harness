/**
 * Host route that files a GitHub issue from the sidebar request form.
 * The entry stays hidden until `enabled` is true and `tokenEnv` names a
 * variable holding a non-empty token. The token is read from the environment
 * only; this plugin does not store it.
 */

import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { BODY_LIMIT } from './text.ts'
import {
  FEATURE_REQUEST_PATH, createFeatureRequestHandler, readProcessToken,
  type FeatureRequestConnection,
} from './handler.ts'

/** Cordis function-plugin name. */
export const name = 'feature-request'
/** The route carrier and the trust fence in front of every request. */
export const inject = ['webServer', 'connection']

/** Feature-request host configuration. */
export interface Config {
  /** When false, the route reports the entry hidden and refuses submission. */
  readonly enabled: boolean
  /** `owner/repo` that receives filed issues. */
  readonly repository: string
  /**
   * Environment variable that holds the GitHub token.
   * The value of the variable is never written into configuration.
   */
  readonly tokenEnv: Volatile<string>
  /** Label applied to each filed issue. */
  readonly label: string
}

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const LABEL = /^\S(?:[\s\S]{0,48}\S)?$/u

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(false),
  repository: z.string().pattern(REPOSITORY).default('Carmelo-Rose/deepseek-harness'),
  tokenEnv: z.string().role('credential-ref').pattern(ENV_NAME).default('DSH_FEATURE_REQUEST_GITHUB_TOKEN').volatile(),
  label: z.string().pattern(LABEL).default('用户需求'),
})

/** The composition's connection service, typed locally: its package is browser-side. */
function connectionOf(ctx: Context): FeatureRequestConnection {
  return Reflect.get(ctx, 'connection') as FeatureRequestConnection
}

/**
 * Register `GET/POST /api/feature-request` behind the connection trust fence.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const handler = createFeatureRequestHandler({
    config,
    connection: connectionOf(ctx),
    readToken: name => readProcessToken(name, process.env),
    fetch: globalThis.fetch,
    now: () => new Date(),
    log: line => { ctx.logger.info(line) },
    maxBodyBytes: BODY_LIMIT,
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: FEATURE_REQUEST_PATH,
    handler,
  }), `feature-request: ${FEATURE_REQUEST_PATH}`)
}
