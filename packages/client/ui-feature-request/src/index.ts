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
  /** Fixed project destination, never accepted from a browser. */
  repository: 'Carmelo-Rose/deepseek-harness'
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
  /** Successful/rejected submissions remain deduplicated for this duration. */
  dedupeMs: number
  /** Maximum remembered submissions; uncertain writes never expire during this plugin life. */
  maxRecords: number
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(false),
  repository: z.const('Carmelo-Rose/deepseek-harness').default('Carmelo-Rose/deepseek-harness'),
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
