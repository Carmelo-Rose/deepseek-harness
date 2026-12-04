/** Tenant-local session records for the Baoluo video remake inbox. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { appendPluginRecord, pluginRecordOf, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-title'
import { z } from 'zod'
import { registerOperatorCallback } from './operator.ts'
import { readRemakeRecord, remakeRecordType } from './record.ts'
import type { RemakeRecord } from './record.ts'

/** Dependencies available in the tenant web Host. */
export const inject = ['webServer', 'sessions', 'sessionController', 'sessionProjections', 'sessionPersistence', 'workspaceRegistry']

const eventsPath = '/api/internal/video-remake/events'
const statusSchema = z.discriminatedUnion('stage', [
  z.object({ jobId: z.string(), mode: z.enum(['product', 'both']), stage: z.literal('submitted') }),
  z.object({ jobId: z.string(), mode: z.enum(['product', 'both']), stage: z.literal('delivered'), filename: z.string(), directory: z.string() }),
])

async function receiveCallback(req: IncomingMessage): Promise<{ sessionId: SessionId; record: RemakeRecord } | 'too-large' | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > 4096) { req.resume(); return 'too-large' }
    chunks.push(chunk)
  }
  let body: unknown
  try { body = JSON.parse(Buffer.concat(chunks, size).toString('utf8')) }
  catch (error) { if (error instanceof SyntaxError) return undefined; throw error }
  if (typeof body !== 'object' || body === null || !('sessionId' in body)) return undefined
  if (typeof body.sessionId !== 'string' || !/^[a-z\d][a-z\d._-]{0,127}$/iu.test(body.sessionId)) return undefined
  const record = readRemakeRecord(body)
  return record === undefined ? undefined : { sessionId: SessionId(body.sessionId), record }
}

/** Install the gateway callback when running in a Baoluo tenant process.
 * @param ctx - route, session and projection owners.
 */
export async function apply(ctx: Context): Promise<void> {
  const tenantToken = process.env.DSH_GATEWAY_SHARE_TOKEN
  if (!tenantToken) return
  const expected = createHmac('sha256', tenantToken).update('video-remake-event-v1').digest()
  await registerOperatorCallback(ctx, expected)
  const projection = await ctx.sessionProjections.register({
    key: 'videoRemakeJobs', stateVersion: 1, stateSchema: z.array(statusSchema).readonly(),
    init: (): readonly RemakeRecord[] => [],
    apply(jobs, event) {
      const pluginRecord = pluginRecordOf(event)
      if (pluginRecord?.type !== remakeRecordType) return jobs
      const record = readRemakeRecord(pluginRecord.data)
      if (record === undefined) return jobs
      return [...jobs.filter(job => job.jobId !== record.jobId), record]
    },
  })
  ctx.effect(() => {
    const lifetime = new AbortController()
    const unregister = ctx.webServer.register({
      kind: 'exact', path: eventsPath,
      handler: async (req, res) => {
        const reply = (status: number, error?: string): void => {
          res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify(error === undefined ? { ok: true } : { error }))
        }
        if (req.method !== 'POST') { res.setHeader('allow', 'POST'); reply(405, 'method not allowed'); return }
        const bearer = /^Bearer ([a-f\d]{64})$/iu.exec(req.headers.authorization ?? '')?.[1]
        if (bearer === undefined || !timingSafeEqual(Buffer.from(bearer, 'hex'), expected)) { reply(401, 'unauthorized'); return }
        try {
          const request = await receiveCallback(req)
          if (request === 'too-large') { reply(413, 'body too large'); return }
          if (request === undefined) { reply(400, 'invalid video remake record'); return }
          const { sessionId, record } = request
          const resolved = await ctx.sessionController.resolveAgent(sessionId)
          if ('error' in resolved) {
            reply(resolved.error.code === 'session/not-found' ? 404 : 503, 'session unavailable')
            return
          }
          lifetime.signal.throwIfAborted()
          const { session } = resolved.agent
          const existing = projection.stateOf(session).find(job => job.jobId === record.jobId)
          if (existing !== undefined && existing.mode !== record.mode) { reply(409, 'job mode differs'); return }
          if (record.stage === 'delivered') {
            if (existing === undefined) { reply(409, 'job not submitted'); return }
            if (existing.stage === 'delivered' && (existing.filename !== record.filename || existing.directory !== record.directory)) {
              reply(409, 'job already delivered'); return
            }
          }
          if (record.stage === 'submitted' && existing === undefined) {
            const titles = ctx.get('sessionTitle')
            if (titles !== undefined && titles.get(session) === undefined) {
              const date = new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' }).replace('/', '')
              titles.rename(session, `视频复刻 - ${date}`)
            }
          }
          if (existing === undefined || (existing.stage === 'submitted' && record.stage === 'delivered')) {
            appendPluginRecord(session, remakeRecordType, record)
          }
          if (!await ctx.sessions.flush(session)) { reply(503, 'session persistence unavailable'); return }
          reply(200)
        } catch (error) {
          ctx.logger.warn(`video-remake callback failed: ${String(error)}`)
          if (!res.headersSent) reply(503, 'could not persist video remake record')
        }
      },
    })
    return () => { lifetime.abort(); unregister() }
  }, 'video-remake: gateway callback')
}
