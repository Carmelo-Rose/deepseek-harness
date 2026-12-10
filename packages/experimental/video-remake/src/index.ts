/** Tenant-local session records for the Baoluo video remake inbox. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { appendPluginRecord, pluginRecordOf, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-title'
import { z } from 'zod'
import { registerOperatorCallback } from './operator.ts'
import { readRemakeRecord, remakeRecordType } from './record.ts'
import { Config, registerImageClassification } from './image-classification.ts'
import type { RemakeRecord, RemakeReplyRecord } from './record.ts'

export { Config } from './image-classification.ts'

/** Dependencies available in the tenant web Host. */
export const inject = ['webServer', 'connection', 'attachments', 'sessions', 'sessionController', 'sessionProjections', 'sessionPersistence', 'workspaceRegistry']

const eventsPath = '/api/internal/video-remake/events'
const jobStatusSchema = z.discriminatedUnion('stage', [
  z.object({ jobId: z.string(), mode: z.enum(['product', 'person', 'both']), stage: z.literal('submitted') }),
  z.object({ jobId: z.string(), mode: z.enum(['product', 'person', 'both']), stage: z.literal('rejected') }),
  z.object({ jobId: z.string(), mode: z.enum(['product', 'person', 'both']), stage: z.literal('delivered'), filename: z.string(), directory: z.string() }),
])
const replyRecordSchema = z.object({
  jobId: z.string(),
  mode: z.enum(['product', 'person', 'both']),
  stage: z.literal('reply'),
  replyId: z.string(),
  message: z.string(),
  repliedAt: z.string(),
  sender: z.string().optional(),
})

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
export async function apply(ctx: Context, config: Config): Promise<void> {
  registerImageClassification(ctx, config)
  const tenantToken = process.env.DSH_GATEWAY_SHARE_TOKEN
  if (!tenantToken) return
  const expected = createHmac('sha256', tenantToken).update('video-remake-event-v1').digest()
  await registerOperatorCallback(ctx, expected)
  const projection = await ctx.sessionProjections.register({
    key: 'videoRemakeJobs', stateVersion: 3,
    stateSchema: z.array(z.object({ record: jobStatusSchema, seq: z.number().int().nonnegative() })).readonly(),
    init: (): readonly { record: Exclude<RemakeRecord, { stage: 'reply' }>; seq: number }[] => [],
    apply(jobs, event) {
      const pluginRecord = pluginRecordOf(event)
      if (pluginRecord?.type !== remakeRecordType) return jobs
      const record = readRemakeRecord(pluginRecord.data)
      if (record === undefined || record.stage === 'reply') return jobs
      return [...jobs.filter(job => job.record.jobId !== record.jobId), { record, seq: event.seq }]
    },
  })
  const repliesProjection = await ctx.sessionProjections.register({
    key: 'videoRemakeReplies', stateVersion: 1,
    stateSchema: z.array(z.object({ record: replyRecordSchema, seq: z.number().int().nonnegative() })).readonly(),
    init: (): readonly { record: RemakeReplyRecord; seq: number }[] => [],
    apply(entries, event) {
      const pluginRecord = pluginRecordOf(event)
      if (pluginRecord?.type !== remakeRecordType) return entries
      const record = readRemakeRecord(pluginRecord.data)
      if (record?.stage !== 'reply') return entries
      return [...entries.filter(item => !(item.record.jobId === record.jobId && item.record.replyId === record.replyId)), {
        record, seq: event.seq,
      }]
    },
  })
  ctx.effect(() => {
    const lifetime = new AbortController()
    const unregister = ctx.webServer.register({
      kind: 'exact', path: eventsPath,
      handler: async (req, res) => {
        const reply = (status: number, error?: string, seq?: number): void => {
          res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify(error === undefined ? { ok: true, seq } : { error }))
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
          const accepted = projection.stateOf(session).find(job => job.record.jobId === record.jobId)
          const existing = accepted?.record
          if (existing !== undefined && existing.mode !== record.mode) { reply(409, 'job mode differs'); return }
          if (record.stage === 'reply') {
            if (existing === undefined) { reply(409, 'job not submitted'); return }
            const prior = repliesProjection.stateOf(session)
              .find(entry => entry.record.jobId === record.jobId && entry.record.replyId === record.replyId)
            if (prior !== undefined) {
              if (JSON.stringify(prior.record) !== JSON.stringify(record)) { reply(409, 'job reply differs'); return }
              reply(200, undefined, prior.seq); return
            }
            const seq = appendPluginRecord(session, remakeRecordType, record)
            if (!await ctx.sessions.flush(session)) { reply(503, 'session persistence unavailable'); return }
            reply(200, undefined, seq); return
          }
          if (record.stage !== 'submitted') {
            if (existing === undefined) { reply(409, 'job not submitted'); return }
            if (existing.stage !== 'submitted' && JSON.stringify(existing) !== JSON.stringify(record)) {
              reply(409, 'job already settled'); return
            }
          }
          if (record.stage === 'submitted' && existing === undefined) {
            const titles = ctx.get('sessionTitle')
            if (titles !== undefined && titles.get(session) === undefined) {
              const date = new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' }).replace('/', '')
              titles.rename(session, `视频复刻 - ${date}`)
            }
          }
          const seq = existing === undefined || (existing.stage === 'submitted' && record.stage !== 'submitted')
            ? appendPluginRecord(session, remakeRecordType, record)
            : accepted?.seq
          if (!await ctx.sessions.flush(session)) { reply(503, 'session persistence unavailable'); return }
          reply(200, undefined, record.stage === 'delivered' ? seq : undefined)
        } catch (error) {
          ctx.logger.warn(`video-remake callback failed: ${String(error)}`)
          if (!res.headersSent) reply(503, 'could not persist video remake record')
        }
      },
    })
    return () => { lifetime.abort(); unregister() }
  }, 'video-remake: gateway callback')
}
