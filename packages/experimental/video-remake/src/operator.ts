/** Persist task progress in the operator's daily Session. */
import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { appendPluginRecord, pluginRecordOf, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-workspace'
import { z } from 'zod'
import { operatorRecordSchema, operatorRecordType, pendingOperatorJobs, type OperatorRecord } from './operator-record.ts'

const deliveryEnvelope = z.object({
  workspaceId: z.string().min(1).max(128),
  date: z.iso.date(),
  record: operatorRecordSchema,
})

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > 64 * 1024) { req.resume(); return undefined }
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) }
  catch (error) { if (error instanceof SyntaxError) return undefined; throw error }
}

/** Install the private callback in a running Baoluo tenant Host.
 * @param ctx - scoped web and Session providers.
 * @param expected - bearer digest derived from this Host's gateway credential.
 * @returns when the operator projection and route are registered.
 */
export async function registerOperatorCallback(ctx: Context, expected: Buffer): Promise<void> {
  const projection = await ctx.sessionProjections.register({
    key: 'videoRemakeOperatorJobs', stateVersion: 2, stateSchema: z.array(operatorRecordSchema).readonly(),
    init: (): readonly OperatorRecord[] => [],
    apply(records, event) {
      const entry = pluginRecordOf(event)
      if (entry?.type !== operatorRecordType) return records
      const parsed = operatorRecordSchema.safeParse(entry.data)
      return parsed.success ? [...records, parsed.data] : records
    },
    wire: { viewSchema: z.number().int().nonnegative(), view: pendingOperatorJobs },
  })
  ctx.effect(() => {
    const lifetime = new AbortController()
    let queue = Promise.resolve()
    const unregister = ctx.webServer.register({
      kind: 'exact', path: '/api/internal/video-remake/operator-events',
      handler: async (req, res) => {
        const reply = (status: number, body: { error: string } | { ok: true; sessionId: SessionId }): void => {
          res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify(body))
        }
        if (req.method !== 'POST') {
          res.setHeader('allow', 'POST')
          reply(405, { error: 'method not allowed' }); return
        }
        const bearer = /^Bearer ([a-f\d]{64})$/iu.exec(req.headers.authorization ?? '')?.[1]
        if (bearer === undefined || !timingSafeEqual(Buffer.from(bearer, 'hex'), expected)) {
          reply(401, { error: 'unauthorized' }); return
        }
        try {
          const input = deliveryEnvelope.safeParse(await readBody(req))
          if (!input.success) { reply(400, { error: 'invalid video remake operator record' }); return }
          const { workspaceId, date, record } = input.data
            const startsTask = record.stage === 'waiting' || record.stage === 'ready'
          const result = queue.then(async () => {
            lifetime.signal.throwIfAborted()
            const workspace = ctx.workspaceRegistry.list().find(item => item.id === workspaceId)
            if (workspace === undefined) { reply(404, { error: 'operator workspace unavailable' }); return }
            const sessionId = SessionId(`video-remake-${date}`)
            let session = ctx.sessions.get(sessionId)
            if (session === undefined) {
              if (await ctx.sessionPersistence.stat(sessionId) === undefined) {
                if (!startsTask) { reply(409, { error: 'operator task not recorded' }); return }
                await ctx.sessionController.create({ sessionId, workspaceId: workspace.id })
                session = ctx.sessions.get(sessionId)
              } else {
                const opened = await ctx.sessionController.resolveAgent(sessionId)
                if (!('error' in opened)) session = opened.agent.session
              }
            }
            if (session === undefined) { reply(503, { error: 'operator session unavailable' }); return }
            if (!workspace.sessionIds.includes(sessionId)) {
              if (session.header.cwd !== workspace.path) {
                reply(409, { error: 'operator session belongs to another workspace' }); return
              }
              await workspace.attachSession(sessionId)
            }
            const records = projection.stateOf(session).filter(job => job.jobId === record.jobId)
            const existing = record.stage === 'reply'
              ? records.find(job => job.stage === 'reply' && job.replyId === record.replyId)
              : records.find(job => job.stage === record.stage)
            const terminal = records.find(job => job.stage === 'delivered' || job.stage === 'rejected')
            if (records.some(job => job.mode !== record.mode)
              || (!startsTask && records.length === 0)
              || (existing === undefined && terminal !== undefined && record.stage !== 'reply')
              || (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(record))) {
              reply(409, { error: 'operator task conflicts with recorded job' }); return
            }
            if (existing === undefined) {
              if (startsTask && records.length === 0) {
                const titles = ctx.get('sessionTitle')
                if (titles !== undefined && titles.get(session) === undefined) titles.rename(session, date)
                await ctx.workspaceRegistry.unarchiveSession(sessionId)
              }
              appendPluginRecord(session, operatorRecordType, record)
            }
            if (await ctx.sessions.flush(session)) reply(200, { ok: true, sessionId })
            else reply(503, { error: 'operator session persistence unavailable' })
          })
          queue = result.then(() => undefined, () => undefined)
          await result
        } catch (error) {
          if (!lifetime.signal.aborted) ctx.logger.warn(`video-remake operator callback failed: ${String(error)}`)
          if (!res.headersSent) reply(503, { error: 'could not persist operator task' })
        }
      },
    })
    return async () => {
      unregister()
      lifetime.abort()
      await queue
    }
  }, 'video-remake: operator callback')
}
