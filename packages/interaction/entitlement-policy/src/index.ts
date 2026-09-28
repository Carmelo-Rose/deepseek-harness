/**
 * The entitlement POLICY home (`ctx.entitlementPolicy`): the single owner of
 * which values a composition permits for each declared key, and how many units
 * of a metered value it may spend per local day. Consumers declare their own
 * vocabularies; this package only narrows them, and never names one itself.
 * @module @deepseek-ai/dsh-entitlement-policy
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { z as zod } from 'zod'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import { entitlementUsageDomainSpec } from './spec.ts'
import type {
  EntitlementCharge, EntitlementDenial, EntitlementKey, EntitlementUsageKey,
  EntitlementUsageRow, EntitlementValue,
} from './types.ts'

export * from './types.ts'
export { entitlementUsageDomainSpec, entitlementUsageRowSchema } from './spec.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    entitlementPolicy: EntitlementPolicyService
  }
}

/** Deployment configuration for the entitlement policy. */
export interface Config {
  /**
   * IANA timezone whose local midnight ends a quota day (for example
   * `Asia/Shanghai`). Deliberately without a default: "per day" is not a
   * determinate span until a deployment names the zone it means, and a
   * silently assumed UTC would move every tenant's reset to the middle of
   * their working day.
   */
  resetTimezone: string
  /**
   * Permitted values per declared key. A key absent here is unrestricted, so
   * the empty default is the pre-entitlement behavior: every composition that
   * configures nothing keeps offering every value its consumers declare.
   */
  allow?: Record<string, (string | number)[]>
  /**
   * Units one value of a key may consume per local day, as
   * `{ <key>: { <value>: <limit> } }`. A value absent here is unmetered, so no
   * usage row is ever written for it.
   */
  dailyLimits?: Record<string, Record<string, number>>
}

/** One declared key's vocabulary and the narrowing configured over it. */
interface DeclaredKey {
  /** Every value the consumer offers, in its own display order. */
  readonly vocabulary: readonly unknown[]
  /** The permitted subset, in vocabulary order; equal to the vocabulary when unconfigured. */
  readonly allowed: readonly unknown[]
}

/**
 * Compose the durable usage-row key for one metered value. Values are
 * stringified because the map admits non-string vocabularies (variant counts
 * are numbers), and the row key must be one stable scalar.
 * @param key - the declared entitlement key.
 * @param value - the value being metered under it.
 * @returns the branded `<key>:<value>` row identity.
 */
export function entitlementUsageKey(key: EntitlementKey, value: unknown): EntitlementUsageKey {
  return `${key}:${String(value)}` as EntitlementUsageKey
}

/**
 * Resolve the local calendar day in one timezone. `en-CA` renders
 * `YYYY-MM-DD`, which is the row format and sorts lexically.
 * @param timezone - the IANA zone whose local midnight ends the day.
 * @param at - the instant to place, in epoch milliseconds.
 * @returns the local day as `YYYY-MM-DD`.
 */
function localDay(timezone: string, at: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(at))
}

/**
 * Per-composition entitlement narrowing and daily metering. Consumers register
 * their vocabularies with {@link EntitlementPolicyService.declare} and ask
 * {@link EntitlementPolicyService.check} in the operation that spends, which is
 * the only place a decision is enforced: a value the schema still admits and
 * the UI no longer offers is refused here.
 */
export class EntitlementPolicyService extends Service {
  static Config: z<Config> = z.object({
    resetTimezone: z.string().required(),
    allow: z.dict(z.array(z.union([z.string(), z.number()]))).default({}),
    dailyLimits: z.dict(z.dict(z.number())).default({}),
  })

  static inject = ['storageDomain', 'sessionProjections']

  /** The IANA zone whose local midnight resets every daily count. */
  readonly resetTimezone: string
  private readonly declared = new Map<string, DeclaredKey>()
  private readonly allowConfig: Record<string, readonly (string | number)[]>
  private readonly limitConfig: Record<string, Record<string, number>>
  private table?: KvTable<EntitlementUsageKey, EntitlementUsageRow>

  /**
   * @param ctx - the composition context carrying storage and session projections.
   * @param config - the deployment's narrowing and daily limits.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'entitlementPolicy')
    /* v8 ignore next -- static Config already defaults `allow` to {}. */
    this.allowConfig = config.allow ?? {}
    /* v8 ignore next -- static Config already defaults `dailyLimits` to {}. */
    this.limitConfig = config.dailyLimits ?? {}
    // A bogus zone is a load-time misconfiguration, not a per-call surprise:
    // Intl throws RangeError here rather than at the first quota read.
    localDay(config.resetTimezone, Date.now())
    this.resetTimezone = config.resetTimezone

    ctx.sessionProjections.register({
      key: 'entitlements',
      stateVersion: 1,
      stateSchema: zod.null(),
      init: () => null,
      // No event narrows an entitlement: the permitted set is a composition
      // fact for the life of the process, so the fold is the identity and the
      // wire view reads the service instead of the state.
      apply: state => state,
      wire: {
        viewSchema: zod.record(zod.string(), zod.array(zod.string())),
        view: () => this.wireView(),
      },
    })
  }

  /** Open and own the deployment's daily-usage domain. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(entitlementUsageDomainSpec)
    this.ctx.effect(() => async () => { await domain.close() }, 'entitlement-policy.domainClose')
    this.table = domain.table('usage')
  }

  /**
   * Register one key's value vocabulary and resolve the narrowing over it.
   * Validates that every configured value names a real member, so a typo like
   * `gpt-image-3` fails this composition's load rather than narrowing to
   * nothing at runtime. A configured key that nothing declares cannot be
   * caught here — no Cordis hook says "every plugin has mounted" — which is
   * what the `verify-entitlement-keys` build gate covers instead.
   * @param key - the entitlement key being declared.
   * @param vocabulary - every value the consumer offers, in display order.
   * @returns the disposer that retracts the declaration, per registry contribution rules.
   */
  declare<K extends EntitlementKey>(key: K, vocabulary: readonly EntitlementValue<K>[]): () => void {
    const configured = this.allowConfig[key]
    if (configured !== undefined) {
      const unknown = configured.filter(value => !vocabulary.some(member => member === value))
      if (unknown.length > 0) {
        throw new Error(`entitlement-policy: allow.${key} names ${unknown.map(value => JSON.stringify(value)).join(', ')}, which ${key} does not offer (offered: ${vocabulary.map(value => String(value)).join(', ')})`)
      }
    }
    const limits = this.limitConfig[key]
    if (limits !== undefined) {
      const unknown = Object.keys(limits).filter(value => !vocabulary.some(member => String(member) === value))
      if (unknown.length > 0) {
        throw new Error(`entitlement-policy: dailyLimits.${key} names ${unknown.map(value => JSON.stringify(value)).join(', ')}, which ${key} does not offer (offered: ${vocabulary.map(value => String(value)).join(', ')})`)
      }
    }
    const allowed = configured === undefined
      ? vocabulary
      : vocabulary.filter(member => configured.some(value => value === member))
    this.declared.set(key, { vocabulary, allowed })
    return () => { this.declared.delete(key) }
  }

  /**
   * The permitted values of one key, in the consumer's display order. An
   * undeclared key reads as empty rather than unrestricted: nothing has said
   * what its vocabulary is, so nothing can be permitted from it.
   * @param key - the entitlement key to read.
   * @returns the permitted values, narrowest-safe when the key is unknown.
   */
  allowedOf<K extends EntitlementKey>(key: K): readonly EntitlementValue<K>[] {
    return (this.declared.get(key)?.allowed ?? []) as readonly EntitlementValue<K>[]
  }

  /**
   * Whether one value of a key is permitted by this composition.
   * @param key - the entitlement key to test under.
   * @param value - the value to test.
   * @returns true when the composition permits it.
   */
  isAllowed<K extends EntitlementKey>(key: K, value: EntitlementValue<K>): boolean {
    return this.allowedOf(key).some(member => member === value)
  }

  /**
   * Judge one operation's charges before it spends: every value must be
   * permitted, and every metered value must have `count` units left today.
   * Admission checks the whole request so an over-quota run is refused as a
   * whole rather than half-produced; the units themselves are spent one at a
   * time through {@link EntitlementPolicyService.consume}.
   * @param charges - the values this operation spends on.
   * @param count - units the operation would consume from each metered value.
   * @returns the first refusal, or `undefined` when the operation may proceed.
   */
  check(charges: readonly EntitlementCharge[], count: number): EntitlementDenial | undefined {
    for (const charge of charges) {
      const declared = this.declared.get(charge.key)
      if (declared === undefined) continue
      if (!declared.allowed.some(member => member === charge.value)) {
        return {
          reason: 'not-allowed',
          key: charge.key,
          value: String(charge.value),
          message: `${charge.key} "${String(charge.value)}" is not available on this account`,
        }
      }
      const limit = this.limitOf(charge)
      if (limit === undefined) continue
      const remaining = limit - this.usedToday(charge)
      if (remaining < count) {
        const left = remaining > 0 ? remaining : 0
        return {
          reason: 'quota-exhausted',
          key: charge.key,
          value: String(charge.value),
          message: `daily limit reached for ${charge.key} "${String(charge.value)}": ${String(limit)} per day, ${String(left)} left`,
          limit,
          remaining: left,
        }
      }
    }
    return undefined
  }

  /**
   * Spend `count` units against every metered value in `charges`. Called at the
   * point the units become real — one produced image, not one requested image —
   * so a retried failure does not bill the same output twice. Unmetered values
   * write no row at all.
   * @param charges - the values this operation spent on.
   * @param count - units to add to each metered value's day.
   * @returns nothing, once every affected row is durable.
   */
  async consume(charges: readonly EntitlementCharge[], count: number): Promise<void> {
    const today = localDay(this.resetTimezone, Date.now())
    for (const charge of charges) {
      if (this.limitOf(charge) === undefined) continue
      const rowKey = entitlementUsageKey(charge.key, charge.value)
      const current = this.requireTable().get(rowKey)
      const used = current !== undefined && current.day === today ? current.used : 0
      await this.requireTable().put(rowKey, Object.freeze({ day: today, used: used + count }))
    }
  }

  /**
   * Units left today for one metered value.
   * @param charge - the key and value to read.
   * @returns the remaining units, or `undefined` when the value is unmetered.
   */
  remainingOf(charge: EntitlementCharge): number | undefined {
    const limit = this.limitOf(charge)
    if (limit === undefined) return undefined
    const remaining = limit - this.usedToday(charge)
    return remaining > 0 ? remaining : 0
  }

  /** The configured daily limit for one charge, or `undefined` when unmetered. */
  private limitOf(charge: EntitlementCharge): number | undefined {
    return this.limitConfig[charge.key]?.[String(charge.value)]
  }

  /** Units already spent on one charge's value today; a stale row reads as zero. */
  private usedToday(charge: EntitlementCharge): number {
    const row = this.requireTable().get(entitlementUsageKey(charge.key, charge.value))
    if (row === undefined) return 0
    return row.day === localDay(this.resetTimezone, Date.now()) ? row.used : 0
  }

  /** The permitted set of every declared key, stringified for the wire. */
  private wireView(): Record<string, readonly string[]> {
    const view: Record<string, readonly string[]> = {}
    for (const [key, declared] of this.declared) {
      view[key] = declared.allowed.map(value => String(value))
    }
    return view
  }

  /** The opened usage table, or a loud failure when read before `Service.init`. */
  private requireTable(): KvTable<EntitlementUsageKey, EntitlementUsageRow> {
    /* v8 ignore next -- cordis does not expose a service on ctx until its Service.init resolves, so no caller can observe `table` unset. */
    if (this.table === undefined) throw new Error('entitlement-policy: usage domain is not open')
    return this.table
  }
}

export default EntitlementPolicyService
