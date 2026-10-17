# 权益策略

[English](entitlement-policy.md) | 中文

[dsh-entitlement-policy](../../packages/interaction/entitlement-policy) 的权益层（`ctx.entitlementPolicy`，`EntitlementPolicyService`）负责收窄一个组合可以为消费方声明的付费选项挑选哪些值，以及一个计量值每个本地日可以花费多少个单位。消费方通过可合并扩展的 `EntitlementMap` 拥有自己的词汇表；本包只负责收窄与计量，从不自己命名任何词汇。它是一项可选能力：不挂载任何配置的组合会继续提供每个消费方声明的每个值，而真正花费某个值的操作会再次判断客户端菜单已经应用过的同一个决定，因此在 UI 之外构造的请求也会遇到同样的拒绝。[包 README](../../packages/interaction/entitlement-policy/README.zh.md) 负责配置与限制；[租户角色权益](../../.agents/notes/implemented/architecture/2026-09-07-tenant-role-entitlements.zh.md) 与[选项级权益](../../.agents/notes/implemented/architecture/2026-09-13-option-level-entitlements.zh.md)负责决策依据。

源码：[`packages/interaction/entitlement-policy/src/index.ts`](../../packages/interaction/entitlement-policy/src/index.ts)

## 声明的词汇表

消费方在挂载时把自己的键合并进 `EntitlementMap`（默认为空）并调用 `declare(key, vocabulary)`；`EntitlementKey` 是所有已合并键的联合类型，`EntitlementValue<K>` 是消费方为 `K` 合并的那个词汇类型。多个消费方只有在词表及顺序完全相同时才能共用同一个键。每次注册有独立的释放函数，最后一个消费方释放后才移除声明。不同词表会抛出 `EntitlementDeclarationConflict`，且不会改变已有声明。

一个操作会为它花费的每个维度构建一个 `EntitlementCharge`——例如一个模型，以及在该次运行要求高清时的高清档位——`check` 会返回一个 `EntitlementDenial`，指出第一个被拒绝的 charge；当每个 charge 都可以放行时则返回 `undefined`。

```ts type-equiv
/**
 * One value being charged against a daily limit. Consumers build these for the
 * axes a single operation spends on — for image generation, the model it runs
 * and the HD tier it runs at.
 */
interface EntitlementCharge {
  /** The declared key the charge counts under. */
  readonly key: EntitlementKey
  /** The value within that key. A value with no configured limit never denies. */
  readonly value: unknown
}
```

```ts type-equiv
/**
 * Why an entitlement check refused, carrying the text a consumer surfaces.
 * Consumers map this onto their own failure channel rather than this package
 * inventing a user-facing surface of its own.
 */
interface EntitlementDenial {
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
```

## 强制执行与计量

`check(charges, count)` 针对剩余的每日余额判断整个操作是否可以放行，但不预留额度。`consume(charges, count)` 每次调用都会扣量。可恢复的消费方使用 `consumeOnce(entitlementOperationId(outputId), charges, count)` 并传入稳定的产出标识：首次原子提交返回 `true`，相同参数重放返回 `false`，不同 charge 或数量则抛出 `EntitlementOperationConflict`。

`entitlement_metering` 的 global 值把用量与操作标识一起保存。两个写入方法都串行执行原子替换，因此并发调用不会丢失增量，也不会只提交去重标记而没有提交用量。每个计量值按部署的 `resetTimezone` 记录日期；非当日用量读作零。操作标识跨日期和重启持续保留。首次打开时通过只读 domain API 导入一次 `entitlement_usage` v1，旧声明和存储文档保持不变。[包 README](../../packages/interaction/entitlement-policy/README.zh.md)负责存储与回退限制。

## 线上视图（wire view）

`entitlements` 会话投影携带每个已声明键的允许值集合，是所有消费方共用的一个通道。没有任何事件会收窄一项权益——允许值集合是该进程生命周期内的一个组合事实——因此该投影的折叠函数是恒等函数，其线上视图直接读取该服务本身。每日余额则被排除在该视图之外。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxentitlementpolicy--entitlementpolicyservice"></a>

### `ctx.entitlementPolicy` — `EntitlementPolicyService`

Per-composition entitlement narrowing and daily metering. Consumers register their vocabularies with EntitlementPolicyService.declare and ask EntitlementPolicyService.check in the operation that spends, which is the only place a decision is enforced: a value the schema still admits and the UI no longer offers is refused here.

```ts cordis-catalog
/**
 * Register one key's value vocabulary and resolve the narrowing over it.
 * Validates that every configured value names a real member, so a typo like
 * `gpt-image-3` fails this composition's load rather than narrowing to
 * nothing at runtime. A configured key that nothing declares cannot be
 * caught here — no Cordis hook says "every plugin has mounted" — which is
 * what the `verify-entitlement-keys` build gate covers instead.
 * Multiple consumers may share the same ordered choices; each disposer
 * retracts only its registration. Different choices reject without changing
 * the existing declaration.
 * @param key - the entitlement key being declared.
 * @param vocabulary - every value the consumer offers, in display order.
 * @returns the disposer that retracts the declaration, per registry contribution rules.
 */
declare<K extends EntitlementKey>(key: K, vocabulary: readonly EntitlementValue<K>[]): () => void

/**
 * The permitted values of one key, in the consumer's display order. An
 * undeclared key reads as empty rather than unrestricted: nothing has said
 * what its vocabulary is, so nothing can be permitted from it.
 * @param key - the entitlement key to read.
 * @returns the permitted values, narrowest-safe when the key is unknown.
 */
allowedOf<K extends EntitlementKey>(key: K): readonly EntitlementValue<K>[]

/**
 * Whether one value of a key is permitted by this composition.
 * @param key - the entitlement key to test under.
 * @param value - the value to test.
 * @returns true when the composition permits it.
 */
isAllowed<K extends EntitlementKey>(key: K, value: EntitlementValue<K>): boolean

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
check(charges: readonly EntitlementCharge[], count: number): EntitlementDenial | undefined

/**
 * Spend `count` units against every metered value in `charges`. Called at the
 * point the units become real — one produced image, not one requested image —
 * with concurrent calls serialized into atomic usage commits. Recoverable
 * consumers use consumeOnce for output deduplication. Unmetered values write
 * no usage row.
 * @param charges - the values this operation spent on.
 * @param count - units to add to each metered value's day.
 * @returns nothing, once every affected row is durable.
 */
async consume(charges: readonly EntitlementCharge[], count: number): Promise<void>

/**
 * Atomically commit daily usage and a stable operation identity. A replay
 * with the same charges and count spends nothing, even after a restart or
 * quota-day reset. Operation identities are retained without expiry.
 * @param operationId - durable output identity, unique within this tenant.
 * @param charges - all axes spent by this output; ordering is immaterial.
 * @param count - nonnegative whole units to add to each metered charge.
 * @returns true for the first durable commit, false for an identical replay.
 * @throws EntitlementOperationConflict for different prior charges or count;
 * storage failures leave usage and identity unchanged.
 */
consumeOnce(operationId: EntitlementOperationId, charges: readonly EntitlementCharge[], count: number): Promise<boolean>

/**
 * Units left today for one metered value.
 * @param charge - the key and value to read.
 * @returns the remaining units, or `undefined` when the value is unmetered.
 */
remainingOf(charge: EntitlementCharge): number | undefined
```

Source: [`packages/interaction/entitlement-policy/src/index.ts`](../../packages/interaction/entitlement-policy/src/index.ts)
<!-- END GENERATED cordis-surface -->
