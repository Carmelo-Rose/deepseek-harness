# Agent Note: Grsai maintenance announcements gate generation admission

Status: implemented

English | [中文](2026-10-04-grsai-maintenance-admission.zh.md)

## Problem

Grsai marks an image model as closed on its own model dashboard. The generate endpoint keeps accepting requests for that route until one fails, so a tenant running on Grsai sees a closed route as selectable in Image2 and can spend a billable attempt on it; the model-facing `generate_image` tool spends one the same way. The dashboard catalog is anonymous and needs no account key, but it is not a documented status API and nothing in the product reads it.

Maintenance is vendor state rather than tenant policy. A deployment on another vendor keeps every route available, and a deployment that mounts nothing behaves exactly as it did before. The announcement also must not become model context: a fact only image generation uses would ride the request prefix of every later turn.

## Decision

`packages/media/grsai-model-status` is an optional Host package. It reads the vendor catalog at startup and at configured local times, holds one Host-wide observation in memory, and refuses matching new generation. It registers no prompt, no tool schema, and no Session event.

### Where refusal is enforced

`image-generation` owns the decision point. `ImageGenerationService.generate()` runs the `image-generation/admit` waterfall with the resolved model and base URL after vendor configuration resolves and before reference-image loading or vendor submission. A listener that refuses makes the run's result reject, and no generate request leaves the process. `resume()` collects an existing vendor task and does not pass admission, because that work is already billed.

The monitor is one listener. Consumers that reach the kernel — `tool-generate-image`, `image2-mode`, `product-pipeline` — are refused by the same check without naming the monitor, so the refusal cannot be bypassed by choosing a different entry point.

### Which routes, and for how long

`generationBaseUrl` is required and names the exact image-generation endpoint this monitor may block. URL comparison trims a trailing slash and rejects embedded credentials or non-HTTP schemes, so a misconfigured value cannot widen blocking to another vendor. Announcements match the resolved vendor route from `resolveImage2Model(selection).model`, which covers the quality-specific variants of a picker choice.

An observation reads as unknown when no check has succeeded, a check failed, the successful check is at least `staleAfterMs` old, or the clock is behind the recorded check. Unknown allows generation: an unreadable vendor dashboard must not stop the product from generating, and no announcement is enforced past its own freshness. `available` means the vendor has not marked the route closed; it claims no successful probe. A catalog response that fails decoding — duplicate image names, a missing status field, an empty image set — refuses the whole observation instead of reading an absent row as available.

### How the observation reaches Host and browser

`snapshot()` returns the current observation without contacting the vendor. `image2-mode` publishes it through the `modelStatus` Remote and returns `null` when no monitor is mounted, which it reads with `ctx.get('grsaiModelStatus')`. `api-remotes` forwards `grsai-model-status/changed`; the composer plugin holds one observation per browser tab, the first mounted chip seat reads it through its hook seat, and that notification republishes it. The picker marks an announced route beside its name, disables it, and withholds its effort submenu; unknown shows secondary status text and stays selectable. Both strings come from the package's locale dictionaries.

### Scheduling

Checks never overlap. One `unref`'d timer targets the earliest strictly future local time among `dailyTimes` in `timeZone`, computed with Temporal so neither the process timezone nor a browser timezone decides the schedule. A late wake checks once and retargets the next future time rather than replaying each missed occurrence, and duplicate times collapse during configuration resolution. Unloading aborts an in-flight request and waits for it to settle before the fiber finishes, so a disposed monitor emits no notification.

## Alternatives considered

**Inferring maintenance from generation failures.** The kernel already reports vendor failures, so no new surface is needed. It loses because discovery then costs one billable attempt per route, and a maintenance refusal arrives after the user's click rather than before it. The shipped monitor runs no paid probe and inspects no account balance.

**Checking the catalog when a request arrives.** Freshness would be exact. It loses because every paying path would carry an extra vendor round trip and a new failure mode, and the announcement changes on a daily cadence rather than per request.

**Enforcing the refusal in `image2-mode` or in `generate_image`.** Each consumer knows its own user action. It loses because the three consumers share one vendor face: a check inside one of them is bypassed the moment the user reaches another, and a decision must be enforced in the operation that makes it.

**Routing maintenance through tenant entitlements.** [`entitlement-policy`](../../../../docs/subsystems/entitlement-policy.md) already narrows what Image2 offers. It loses because entitlements narrow a vocabulary a deployment configured, while maintenance changes without any deployment edit; a role file would have to be rewritten each time the vendor closes or reopens a route. Entitlements remain the channel for what an operator decides.

**Failing closed when a check fails.** A refusal on missing evidence errs toward not billing. It loses because the catalog endpoint belongs to a vendor dashboard rather than a status API, so its response fields change without warning; making the product unable to generate whenever that page is unreadable trades the vendor's outage for ours.

**A Session event or a session projection for the announcement.** [Option-level entitlements](../architecture/2026-09-13-option-level-entitlements.md) reached the client through a session projection. It loses here because the observation is Host-wide, identical for every session, and never enters a model request, so a durable event would log one repeated row per session. The model-visible fact is the refusal, which the consuming tool's logged error result already reconstructs.

## Verification

[`tests/catalog.spec.ts`](../../../../packages/media/grsai-model-status/tests/catalog.spec.ts) pins the accepted closed markers, the exclusion of text and video rows, and the rejected ambiguous responses. [`tests/plugin.spec.ts`](../../../../packages/media/grsai-model-status/tests/plugin.spec.ts) pins startup plus the 09:00, 13:00, 16:00 and next-morning checks, blocking only the configured route, the failed-check and expired-observation fallback to unknown with recovery, removal of admission and scheduled checks on unload, an aborted in-flight check with no late notification, and a catalog read that completes after unloading. It also refuses every malformed configuration — non-HTTP or credentialed URLs, a time outside `HH:mm`, an empty schedule, a time zone `Intl` cannot resolve, and budgets outside a Node timer — and refuses an announcement that carries no explanation. [`tests/loader.spec.ts`](../../../../packages/media/grsai-model-status/tests/loader.spec.ts) boots `apps/cli` under the shipped `headless` profile with a local catalog and a mock model provider, and asserts one catalog read, zero generate requests, and the kernel's refusal message captured through the test-only observer plugin.

In the owning consumers, [`image-generation.spec.ts`](../../../../packages/media/image-generation/tests/image-generation.spec.ts) refuses admission before any fetch and restores the waterfall after the listener disposes; [`image2-mode.spec.ts`](../../../../packages/media/image2-mode/tests/image2-mode.spec.ts) lists `modelStatus` among the published Remote methods, reads `null` while no monitor is mounted, and returns the mounted observation; [`remote-events.host.spec.ts`](../../../../packages/api/remotes/tests/remote-events.host.spec.ts) forwards `grsai-model-status/changed` to both readers; [`composer.client.spec.tsx`](../../../../packages/client/ui-image2/tests/composer.client.spec.tsx) renders the announcement on the chip and in the disabled menu row and keeps an unknown route selectable; its seat suites drive the published source through the first mounted read, the second seat that shares it, a rejected Remote result that keeps the last observation marked unknown, a first rejection that leaves no observation, and a read that answers after a newer one started. [`snapshots/session/grsai-model-maintenance`](../../../../snapshots/session/grsai-model-maintenance/snapshot.yml) replays the authored composition keylessly, and the [capability-seam table](../../../../docs/capability-seams.md) records `ctx.grsaiModelStatus` with its provider and consumer.

## Consequences

New generation through the shared kernel now passes a listener chain that any mounted plugin can register on; `image-generation` documents the refusal and its one unaffected path, `resume`. A maintenance window that opens between checks is refused only at the next check, and a window that the vendor closes without announcing it stays unobserved — three daily reads is a deployment choice, not a guarantee.

Restarting the Host loses the observation and re-reads the catalog at startup, so an availability gap costs one check rather than the previous announcement's lifetime. The Image2 picker's disabled row is presentation of the same refusal the kernel enforces, so a client that renders stale state still cannot bill a closed route.

Nothing ships the monitor: `apps/cli/config/examples/grsai-model-status/cordis.patch.yml` is an opt-in overlay and no shipped profile or bundle mounts it, so the default composition, its snapshots, and other vendors are unchanged. [The image-generation and Image2 note](2026-08-21-generate-image-and-image2-mode.md) remains the owning record for the vendor face; its `isError` taxonomy now also covers a refused admission.
