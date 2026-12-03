/** Backend-only progress records for video generation. */
import type { Context } from '@deepseek-ai/cordis'
import { mkdir, open } from 'node:fs/promises'
import { dirname } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'

/** Named stage of one video generation. */
export type VideoStage = 'preparing' | 'submitting' | 'accepted' | 'polling' | 'downloading' | 'completed'
/** Report a stage and optional provider identity or safe error details. */
export type VideoTrace = (stage: VideoStage, details?: {
  attempt?: number
  vendorTaskId?: string
  vendorStatus?: 'failed' | 'violation'
  vendorErrorCategory?: 'connection-reset'
}, error?: unknown) => Promise<void>

function errorFields(error: unknown): { errorCodes?: string[]; status?: number } {
  const codes: string[] = []
  const seen = new Set<Error>()
  const pending: unknown[] = [error]
  let status: number | undefined
  while (pending.length && seen.size < 10) {
    const cause = pending.shift()
    if (!(cause instanceof Error) || seen.has(cause)) continue
    seen.add(cause)
    if ('code' in cause && typeof cause.code === 'string' && /^[A-Z0-9_]{1,80}$/u.test(cause.code)) codes.push(cause.code)
    if ('status' in cause && typeof cause.status === 'number' && cause.status >= 100 && cause.status <= 599) status = cause.status
    pending.push(cause.cause)
    if (cause instanceof AggregateError) {
      const errors: readonly unknown[] = cause.errors
      pending.push(...errors.slice(0, 10))
    }
  }
  return { ...(codes.length === 0 ? {} : { errorCodes: codes }), ...(status === undefined ? {} : { status }) }
}

/**
 * Log generation stages without recording prompts, media, URLs, or credentials.
 * @param ctx - fallback logging owner.
 * @param identity - caller and session identifiers.
 * @returns stage and terminal reporters for one generation.
 */
export function videoDiagnostics(ctx: Context, identity: { sessionId?: string; jobId: string; model: string }): {
  trace: VideoTrace
  fail: (error: unknown, outcome?: 'failed' | 'timeout' | 'cancelled' | 'dispose') => Promise<void>
} {
  let stage: VideoStage = 'preparing'
  const path = dshHomePath('storages', 'video_generation_diagnostics.jsonl')
  const write = async (fields: object): Promise<void> => {
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      const file = await open(path, 'a', 0o600)
      try {
        await file.appendFile(`${JSON.stringify({ at: new Date().toISOString(), ...identity, ...fields })}\n`, 'utf8')
      } finally {
        await file.close()
      }
    } catch (_error) {
      try {
        process.stderr.write('videoGeneration: diagnostic output unavailable\n')
      } catch (_stderrError) {
        try {
          ctx.logger.warn('videoGeneration: diagnostic output unavailable')
        } catch (_loggerError) { /* both diagnostic sinks are unavailable */ }
      }
    }
  }
  return {
    async trace(next, details, error) {
      stage = next
      await write({ stage, ...details, ...(error === undefined ? {} : errorFields(error)) })
    },
    async fail(error, outcome = 'failed') {
      await write({ stage, outcome, ...errorFields(error) })
    },
  }
}
