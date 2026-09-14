# Agent Note: Option-level entitlements

Status: implemented

English | [中文](2026-09-13-option-level-entitlements.zh.md)

## Problem

[Tenant role entitlements](2026-09-07-tenant-role-entitlements.md) gave the gateway a per-role composition layer, but the only thing a role could express about image generation was presence or absence: the `member` overlay disabled `tool-generate-image`, `image2-mode`, and `ui-image2` outright. Its own "Deliberate non-goals" recorded why — Image2 had no configuration surface worth narrowing at the time.

It has one now. A single Image2 run picks a model from five, a quality tier, an effort tier on two of those models, one of five parallel slot counts, and a transparent background, and those axes multiply into an order-of-magnitude spread in what one click costs. A deployment that wants an ordinary tenant to generate images cheaply had exactly two settings available: everything, or nothing. Nothing was also the only way to bound spend, because no path counted what a tenant had already produced.

The agent loop was a second, quieter hole. `generate_image` takes no model argument and runs the kernel default, so narrowing models says nothing about it — but it bills the same vendor, and an unmetered tool inside an agent loop is an unbounded one.

## Decision

Entitlements are a composition-level narrowing of vocabularies consumers own, plus a daily meter on the values that cost money.

### A policy that narrows but never defines

`packages/interaction/entitlement-policy` follows `sandbox-policy`'s shape deliberately: a deployment value resolved once, advertised to consumers, enforced in the operation that acts. `ctx.entitlementPolicy` holds `allow` and `dailyLimits`, and both default to empty, which permits everything. That default is what makes the package safe to add: headless, CLI, SDK, and the ordinary web app compose nothing new, and no snapshot moves.

The vocabularies live with their consumers. `EntitlementMap` is an empty merge-extensible interface, so `image2-mode` declares `image2.model`, `image2.hdSize`, and `image2.variants` by declaration merging plus one `declare()` call per key, and adding an entitlement later never edits the policy package. `declare()` returns a disposer because a registry contribution is an effect. It also validates the configured values against the vocabulary, so `gpt-image-3` in a role file fails that tenant's backend at load — the same loudness the existing unknown-role path already has.

It lives under `packages/interaction/` rather than a new group because `permission` is already there and the two are siblings: permission governs what a session's sandbox may do, entitlement governs what a tenant may choose. A group holding one package would be speculative structure; promoting it to `packages/entitlement/` once a provider seam actually appears is a rename.

### Enforcement, not presentation

The permitted sets reach clients through an `entitlements` session projection, so `Image2Chip` renders three menus from the projection rather than from module constants, and a stored selection that an account may no longer run is clamped rather than trusted. A projection was chosen over an Image2-specific Remote because the channel is then shared: the next module to declare a key gets client-side narrowing without wiring anything.

None of that is enforcement. `image2-mode` judges the same decision where it spends. `generate` checks after `resolveSelection`, and `retrySlot` checks *both* of its routes — the `model` override and the plain replay that inherits the row's own model — because a downgraded tenant must not keep running last week's model off an old history row. `resolveSelection` also narrows its own default: `IMAGE2_DEFAULT_MODEL` is `gpt-image-2`, so a composition forbidding that model would otherwise resolve an omitted selection to a value the next check refuses.

### Metering at the commit point

The `entitlement_usage` domain (v1) holds one row per metered value, keyed `<key>:<value>`, carrying a day and a count. A row whose day is not today reads as zero, so the daily reset is a read-time comparison — no sweep, no retention policy, and a row count bounded by metered values rather than uptime. Tenant isolation is inherited rather than implemented: the `json` backend roots at `dshHomePath('storages')` and the gateway already gives each tenant its own `DSH_HOME`.

Admission checks the whole request against the balance, but units are spent only as images commit. Charging at admission would double-bill every `retrySlot`, because a retry re-runs a slot the original request already paid for. Committing is also the honest reading of "how many images per day": a failed slot produced nothing.

`resetTimezone` has no default. "Per day" names no determinate span until a deployment says whose midnight ends it, and a silently assumed UTC would reset mid-afternoon for the deployment this was built for.

### Where the tightening lives

`gateway/tenant.cordis.patch.yml` carries the narrow baseline and `gateway/roles/admin.cordis.patch.yml` widens it explicitly. The inverse — each role stating its own narrowing — was rejected in the previous note for a reason that still holds: a role added later that forgets the line would inherit everything. `member` no longer disables the three image rows; it takes the baseline's allow set with lower daily ceilings, which is the whole point of this change.

The policy is composed only for gateway tenants. Mounting it in `packages/bundle/web-app/cordis.patch.yml` was considered and dropped, because `resetTimezone` is required and there is no honest value to put there for a profile that meters nothing; absence already means unrestricted, and it also skips opening a usage domain nobody reads.

### A build-time gate for unknown keys

A configured key nothing declares cannot fail at load: the service only sees keys consumers register, and Cordis has no hook reporting that every plugin has mounted. A typo would therefore narrow nothing, silently, which the repository forbids. `scripts/verify-entitlement-keys.ts` reads the declared set out of declaration merging and rejects any composition key outside it.

## Deliberate non-goals

- **No effort-tier or background entitlement.** Both cost money, and `sunburst` reaches `max`. They are out of scope here, and forbidding a model already forbids its tiers, since only `flare` and `sunburst` have any. Adding one later is a `declare module` block and a `declare()` call.
- **No per-user entitlements.** The axis is the role, as before.
- **No balance surface.** `remainingOf` is in-process only; a spent limit surfaces through the failure presentation that already exists, not a new quota UI.
- **No widening.** `allow` can only shrink what a consumer declares.

## Alternatives considered

**A configuration-driven model list.** Rejected: the five models are a TypeScript union that `IMAGE2_MODEL_CAPABILITIES` and the vendor resolver both key on. Making the list configurable would move a type-checked vocabulary into YAML to gain nothing — the entitlement layer needs to narrow the list, not define it.

**A string-keyed entitlement bag.** Rejected in favour of declaration merging, which is how `SessionEventMap`, `SessionProjectionMap`, and `StorageForms` already stay extensible without losing type safety.

**Charging quota at admission.** Rejected: it double-bills retries, as above.

**Rendering a quota refusal as a `local` error.** `errorSource: 'local'` is the accurate classification, since the refusal is ours rather than the vendor's. `vendor` was chosen anyway, on the deployment owner's call, so a spent limit reads in the grid exactly like an upstream rejection rather than looking like a product defect. The cost is a misclassified source in the one place it appears.

## Consequences

A role can now hand an ordinary tenant a cheap subset of the image surface with a daily ceiling, instead of choosing between the whole feature and none of it. `member` gains image generation it previously did not have, narrowed to two models at standard quality, at most two slots per run, and lower daily limits than the shared baseline.

Any later module that offers a paid choice gets the same treatment for one `declare module` block, one `declare()` call, and a `check` in the operation that spends — with the client-side narrowing already carried by the shared projection.

`generate_image` is now metered under `generateImage.images`. The key has a single-member vocabulary because the tool offers no choice; it exists to be counted, not narrowed.

## Testing

The entitlement package's suite covers the unconfigured composition permitting everything, narrowing order, the loud failure at `declare()`, commit-time metering that a retry does not double-bill, the timezone-local reset across a day boundary, an undeclared key passing a charge unjudged, the projection's identity fold over an unrelated event, and the disposal of both the declaration and the usage domain. `image2-mode`'s suite covers admission on all three axes, the narrowed default including the HD-only-model walk past a forbidden size, both `retrySlot` routes — the downgraded-replay case boots a second composition over the first one's storage root, so it refuses a real history row rather than a constructed one — and quota denial on both the plain-model and HD-size axes, including a `retrySlot` whose own retry re-spends an exhausted balance. `tool-generate-image`'s new suite covers the same admission and metering shape for its single-member `generateImage.images` key: refusal before the vendor is ever called, and metering only the slots that actually committed an image. The gate has its own spec proving it rejects a misspelled key and does not mistake a daily-limit value for one.

`gateway/tests/tenant-role-entitlements.spec.ts` and `gateway/tests/managed-workspace-composition.spec.ts` assert the shipped `member`/`admin` overlays and the shared tenant overlay's inserted `entitlement-policy` row; both are now wired into the default `pnpm run test` collection (`vitest.config.ts`), which they were not at the time this decision first landed. The existing non-entitlement `image2-mode` and `tool-generate-image` suites are unchanged and still pass, which is the evidence that composing no policy changes nothing.
