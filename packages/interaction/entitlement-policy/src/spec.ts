/**
 * Durable storage-domain declaration for daily entitlement usage.
 * @module @deepseek-ai/dsh-entitlement-policy/src/spec
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { EntitlementMeteringState, EntitlementUsageKey, EntitlementUsageRow } from './types.ts'

/** Runtime schema for one metered value's current-day count. */
export const entitlementUsageRowSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  used: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}) satisfies z.ZodType<EntitlementUsageRow>

/**
 * Daily usage counts keyed by `<entitlementKey>:<value>`.
 *
 * The domain holds one row per metered value rather than one row per day: a
 * row whose `day` is not the current local day reads as zero, so the daily
 * reset is a read-time comparison and needs no scheduled sweep and no
 * retention policy. The rows a deployment accumulates are therefore bounded by
 * the number of metered values, not by how long it has been running.
 *
 * Isolation comes from the backend root, not from anything recorded here: the
 * default `json` backend roots at `dshHomePath('storages')`, and the LAN
 * gateway gives every tenant its own DSH_HOME, so one tenant's counts are
 * unreachable from another's and switching workspace does not reset them.
 */
export const entitlementUsageDomainSpec = defineDomain({
  name: 'entitlement_usage',
  version: 1,
  tables: {
    usage: domainTable<EntitlementUsageKey, EntitlementUsageRow>(entitlementUsageRowSchema),
  },
})

/** Runtime schema for the atomic usage-and-deduplication successor. */
export const entitlementMeteringStateSchema = z.object({
  legacyImported: z.boolean(),
  usage: z.record(z.string(), entitlementUsageRowSchema),
  operations: z.record(z.string(), z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    charges: z.array(z.string().transform(value => value as EntitlementUsageKey)).readonly(),
  })),
}) satisfies z.ZodType<EntitlementMeteringState>

/** Atomic daily usage and stable operation ledger; legacy entitlement_usage stays unchanged. */
export const entitlementMeteringDomainSpec = defineDomain({
  name: 'entitlement_metering',
  version: 1,
  global: {
    schema: entitlementMeteringStateSchema,
    initial: Object.freeze({ legacyImported: false, usage: {}, operations: {} }) satisfies EntitlementMeteringState,
  },
  tables: {},
})
