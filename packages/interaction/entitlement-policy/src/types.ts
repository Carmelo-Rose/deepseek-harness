/**
 * The entitlement vocabulary shared by the policy service, its consumers, and
 * the wire view clients read. {@link EntitlementMap} is the merge point: it is
 * empty here on purpose, and every consumer that offers a narrowable choice
 * merges its own keys into it.
 * @module @deepseek-ai/dsh-entitlement-policy/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'

/**
 * Merge-extensible map from entitlement key to that key's value vocabulary.
 * Empty by design: this package owns narrowing, never the vocabularies
 * themselves, so a consumer adds a key by declaration merging against this
 * interface and calling `declare()` at mount. Adding an entitlement therefore
 * never edits this package.
 *
 * @example
 * ```ts
 * declare module '@deepseek-ai/dsh-entitlement-policy/types' {
 *   interface EntitlementMap {
 *     'image2.model': Image2ModelChoice
 *   }
 * }
 * ```
 */
export interface EntitlementMap {}

/**
 * One declared entitlement key. Degrades to `string` in a program where no
 * consumer has merged a key — this package's own, and any test of it — because
 * `keyof` an empty interface is `never`, which would make every signature here
 * uncallable rather than merely unconstrained.
 */
export type EntitlementKey = [keyof EntitlementMap] extends [never]
  ? string
  : Extract<keyof EntitlementMap, string>

/** The value vocabulary one declared key ranges over. */
export type EntitlementValue<K extends EntitlementKey> = K extends keyof EntitlementMap
  ? EntitlementMap[K]
  : unknown

/**
 * The durable identity of one metered value: `<key>:<value>`. Branded because
 * it is the row key of the `entitlement_usage` domain and therefore crosses a
 * durable file boundary, where a bare `string` would not say which of the many
 * string-shaped ids it is.
 */
export type EntitlementUsageKey = Branded<'EntitlementUsageKey'>

/** One day's usage of a single metered value. */
export interface EntitlementUsageRow {
  /** The local day this count belongs to, `YYYY-MM-DD` in the configured reset timezone. */
  readonly day: string
  /** Units consumed on that day. A row whose `day` is not today reads as zero. */
  readonly used: number
}

/** Stable identity of one committed output's metering operation, reused after recovery. */
export type EntitlementOperationId = Branded<'EntitlementOperationId'>

/** Durable record preventing the same output from being charged twice. */
export interface EntitlementMeteringOperation {
  /** Local day on which this operation first committed. */
  readonly day: string
  /** Number of units committed against each charge. */
  readonly count: number
  /** Sorted charge identities, including unmetered values, for detecting conflicting id reuse. */
  readonly charges: readonly EntitlementUsageKey[]
}

/** Atomic successor state containing daily usage and committed operation identities. */
export interface EntitlementMeteringState {
  /** True after the unchanged legacy usage domain has been imported once. */
  readonly legacyImported: boolean
  /** Current count per serialized EntitlementUsageKey; stale days read as zero. */
  readonly usage: Readonly<Record<string, EntitlementUsageRow>>
  /** Committed operations keyed by serialized EntitlementOperationId; records are retained across quota days. */
  readonly operations: Readonly<Record<string, EntitlementMeteringOperation>>
}

/**
 * One value being charged against a daily limit. Consumers build these for the
 * axes a single operation spends on — for image generation, the model it runs
 * and the HD tier it runs at.
 */
export interface EntitlementCharge {
  /** The declared key the charge counts under. */
  readonly key: EntitlementKey
  /** The value within that key. A value with no configured limit never denies. */
  readonly value: unknown
}

/**
 * Why an entitlement check refused, carrying the text a consumer surfaces.
 * Consumers map this onto their own failure channel rather than this package
 * inventing a user-facing surface of its own.
 */
export interface EntitlementDenial {
  /** `not-allowed` for a value outside the permitted set, `quota-exhausted` for a spent daily limit. */
  readonly reason: 'not-allowed' | 'quota-exhausted'
  /** The key that refused. */
  readonly key: EntitlementKey
  /** The refused value, stringified for display. */
  readonly value: string
  /** One sentence naming the refusal, suitable for a user-visible error detail. */
  readonly message: string
  /** The daily limit that refused; present only for `quota-exhausted`. */
  readonly limit?: number
  /** Units still left today (never negative); present only for `quota-exhausted`. */
  readonly remaining?: number
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /**
     * The permitted value set of every declared entitlement key, as the client
     * needs it to hide options it may not offer. One channel for every
     * consumer: a module that declares a key gets its narrowing pushed to
     * clients without opening a Remote of its own. Daily quota balances are
     * deliberately absent — a balance is not a menu, and publishing one would
     * make remaining spend visible where no UI asked for it.
     */
    entitlements: Readonly<Record<string, readonly string[]>>
  }
}
