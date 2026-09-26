/**
 * Tenant-level report candidates: the products a reader kept for follow-up,
 * keyed by lane + product id so a pick survives across every daily report of
 * that lane (the seed a later watch list grows from).
 *
 * Storage is a `storageDomain` KV table inside the tenant's own DSH_HOME, so
 * tenants are isolated by the process boundary the gateway already draws.
 * Every route still takes report coordinates: the lane is read from the
 * authorized report's batch, never from the request, so a reader only ever
 * touches the candidates of a lane they hold a report for.
 * @module @deepseek-ai/dsh-experimental-luopan-report/candidates
 */

import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { DeliveryError } from './http-util.ts'
import { accessOf, authorizeReportAccess, serve } from './report-data.ts'
import {
  CANDIDATES_LIST_PATH,
  CANDIDATES_PUT_PATH,
  CANDIDATES_REMOVE_PATH,
} from './report-api.ts'
import type {
  CandidatesListReply,
  CandidatesPutReply,
  CandidatesRemoveReply,
  LuopanCandidate,
  LuopanCandidateInput,
} from './report-api.ts'

/** A lane keeps at most this many candidates; a pick beyond it is refused. */
const MAX_CANDIDATES = 500
/** Douyin product ids are decimal digit strings. */
const PRODUCT_ID = /^\d{1,32}$/

const text = (max: number) => z.string().max(max)

/** Browser-supplied product fields, bounded before they are stored. */
const inputShape = {
  productId: z.string().regex(PRODUCT_ID),
  scopeKey: z.string().min(1).max(200),
  title: text(500),
  shop: text(200),
  category: text(200),
  url: text(2000),
  image: text(2000),
  rank: z.number().int().positive().optional(),
  payAmount: text(100),
  price: text(100),
}
const candidateInputSchema = z.object(inputShape) as z.ZodType<LuopanCandidateInput>

const candidateSchema = z.object({
  ...inputShape,
  lane: z.string().min(1).max(64),
  addedAt: z.number().int().nonnegative(),
  source: z.object({ sessionId: z.string().min(1).max(200), reportId: z.string().min(1).max(9), date: z.string().max(10) }),
}) as z.ZodType<LuopanCandidate>

/** Candidates keyed by `<lane>:<productId>`. */
export const luopanCandidatesDomainSpec = defineDomain({
  name: 'luopan_candidates',
  version: 1,
  tables: {
    candidates: domainTable<string, LuopanCandidate>(candidateSchema),
  },
})

type CandidatesDomain = Domain<typeof luopanCandidatesDomainSpec>

function candidateKey(lane: string, productId: string): string {
  return `${lane}:${productId}`
}

/**
 * Register the three candidate routes over the tenant's candidates domain.
 * Called only where a `storageDomain` exists, so a composition without
 * storage simply serves no candidate routes.
 * @param ctx - context carrying `storageDomain`, the web server, and the report services.
 * @param database - lazy read-only compass.db connection used to authorize the report.
 */
export function registerCandidateRoutes(ctx: Context, database: () => DatabaseSync): void {
  let opened: Promise<CandidatesDomain> | undefined
  // A failed open is not cached, so the next request retries instead of failing forever.
  const domain = (): Promise<CandidatesDomain> => (opened ??= ctx.storageDomain.open(luopanCandidatesDomainSpec).catch((error: unknown) => {
    opened = undefined
    throw error
  }))
  ctx.effect(() => () => {
    const pending = opened
    opened = undefined
    void pending?.then(handle => handle.close(), () => undefined)
  }, 'luopan-report: candidates domain')

  const laneOf = async (body: Record<string, unknown>): Promise<{ lane: string; sessionId: string; reportId: string; date: string }> => {
    const { sessionId, reportId } = accessOf(body)
    const { batch } = await authorizeReportAccess(ctx, database, sessionId, reportId)
    return { lane: batch.lane, sessionId, reportId, date: sessionId.slice(`luopan-${batch.lane}-`.length) }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CANDIDATES_LIST_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<CandidatesListReply> => {
      const { lane } = await laneOf(body)
      const table = (await domain()).table('candidates')
      const candidates = [...table.entries()]
        .filter(([key]) => key.startsWith(`${lane}:`))
        .map(([, value]) => value)
        .sort((left, right) => right.addedAt - left.addedAt)
      return { candidates }
    }),
  }), `luopan-report: POST ${CANDIDATES_LIST_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CANDIDATES_PUT_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<CandidatesPutReply> => {
      const { lane, sessionId, reportId, date } = await laneOf(body)
      const parsed = candidateInputSchema.safeParse(body.candidate)
      if (!parsed.success) throw new DeliveryError(400, 'invalid candidate')
      const table = (await domain()).table('candidates')
      const key = candidateKey(lane, parsed.data.productId)
      const existing = table.get(key)
      if (existing === undefined && [...table.keys()].filter(value => value.startsWith(`${lane}:`)).length >= MAX_CANDIDATES) {
        throw new DeliveryError(409, 'candidate limit reached')
      }
      const candidate: LuopanCandidate = {
        ...parsed.data,
        lane,
        addedAt: existing?.addedAt ?? Date.now(),
        source: existing?.source ?? { sessionId, reportId, date },
      }
      await table.put(key, candidate)
      return { candidate }
    }),
  }), `luopan-report: POST ${CANDIDATES_PUT_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CANDIDATES_REMOVE_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<CandidatesRemoveReply> => {
      const { lane } = await laneOf(body)
      const { productId } = body
      if (typeof productId !== 'string' || !PRODUCT_ID.test(productId)) throw new DeliveryError(400, 'invalid productId')
      const removed = await (await domain()).table('candidates').delete(candidateKey(lane, productId))
      return { removed }
    }),
  }), `luopan-report: POST ${CANDIDATES_REMOVE_PATH}`)
}
