/** Hosted feature requests: trusted Connection routes and server-only GitHub credentials. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import { RequestHandler } from './host/handler.ts'
import { AVAILABILITY_ROUTE, SUBMIT_ROUTE } from './shared.ts'

/** Cordis function-plugin name. */
export const name = 'ui-feature-request'
/** Authentication and credential services required by the Host. */
export const inject = ['connection', 'credentials']

/** Deployment-owned request submission policy. */
export interface Config {
  /** Explicit hosted-Web opt-in; absent configuration keeps the entry hidden. */
  enabled: boolean
  /** Server-owned GitHub owner/repository destination, never accepted from a browser. */
  repository: string
  /** Existing target-repository label applied to every new Issue. */
  issueLabel: string
  /** Existing credential reference name; never a token value. */
  credentialRef?: string
  /** Title limit in UTF-16 code units. */
  titleLimit: number
  /** Description limit in UTF-16 code units. */
  descriptionLimit: number
  /** GitHub write and response deadline in milliseconds. */
  timeoutMs: number
  /** Global admission window for this deployment's single operator. */
  rateWindowMs: number
  /** Maximum new writes per admission window. */
  maxSubmissions: number
  /** Exact-content success deduplication window; successful ids remain reserved until unload. */
  dedupeMs: number
  /** Maximum retained request ids; successful and uncertain writes persist until unload. */
  maxRecords: number
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(false),
  repository: z.string().pattern(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/).default('Carmelo-Rose/deepseek-harness'),
  issueLabel: z.string().min(1).max(50).pattern(/^[^\p{Cc}\s](?:[^\p{Cc}]*[^\p{Cc}\s])?$/u).default('用户需求'),
  credentialRef: z.string().pattern(/^[A-Za-z_][A-Za-z0-9_]*$/),
  titleLimit: z.natural().min(1).max(256).default(200),
  descriptionLimit: z.natural().min(1).max(16384).default(10000),
  timeoutMs: z.natural().min(1).max(600000).default(15000),
  rateWindowMs: z.natural().min(1).max(86400000).default(60000),
  maxSubmissions: z.natural().min(1).max(100).default(3),
  dedupeMs: z.natural().min(1).max(86400000).default(3600000),
  maxRecords: z.natural().min(1).max(10000).default(1000),
})

/**
 * Register authenticated routes; missing opt-in or credential hides the browser entry.
 * @param ctx - Host plugin context with Connection and Credentials.
 * @param config - Validated deployment configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const ref = config.credentialRef as CredentialRef | undefined
  const handler = new RequestHandler(config, async () => {
    if (!config.enabled || ref === undefined) return undefined
    return (await ctx.credentials.resolve(ref))?.value
  })
  ctx.connection.fetch.register({
    path: `/${AVAILABILITY_ROUTE}`, methods: ['GET'], requestBody: 'buffered',
    fetch: () => handler.availability(),
  })
  ctx.connection.fetch.register({
    path: `/${SUBMIT_ROUTE}`, methods: ['POST'], requestBody: 'streaming',
    fetch: request => handler.submit(request),
  })
  ctx.effect(() => () => handler.dispose(), 'feature-requests: settle outstanding GitHub writes')
}
