# Agent Note: Service methods cache in ordinary fields, not JS private fields

Status: implemented

English | [中文](2026-09-04-service-methods-avoid-private-fields.zh.md)

## Problem

`ConversationController.composerToolRoster()` memoized its roster in a `#toolRoster` JS private field. Every browser plugin that reads the roster does so through the injected service — `ctx.conversation.composerToolRoster()` — and Cordis hands out services through a traceable proxy: `createTraceable` wraps each method so `createShadowMethod` re-binds `this` to a shadow of the instance ([vendor/cordis/src/utils.ts](../../../../vendor/cordis/src/utils.ts)). A JS private field is keyed to the instance's own brand, so reading one through that shadow throws `TypeError: Cannot read private member #toolRoster from an object whose class did not declare it`.

The failure reached the product: `ui-image-to-prompt` and `ui-product-pipeline` call the method at the top of their browser `apply()`, so both fibers failed and the Web boot page showed `Failed to load plugins` with `loader fibers failed`. `ui-image2` carries the same call in its composer-mode plugin, which had not been activated when the defect landed. Unit tests missed all three because every suite substitutes a plain object for `ctx.conversation`.

## Decision

`ConversationController` caches the roster in the TypeScript `private toolRoster` field its neighbours already use. TypeScript privacy is erased at runtime, so the property lives on the instance the shadow proxy forwards to, and the memo keeps one snapshot per controller across every calling context.

Cordis service classes in this repository do not hold `#private` state that a service method reads. The remaining 76 `extends Service` classes already follow this; `#toolRoster` was the only exception.

## Alternatives considered

**Defer the roster read into the slot-inject callback.** The two failing plugins call `composerToolRoster()` at `apply()` top level and pass the snapshot into their chip's inject face; moving the call inside the callback would have hidden the crash for those two entries while leaving the same trap for the next caller, and it does not fix `ui-image2`, whose call has the same shape.

**Unwrap the receiver inside the method** (read `this[symbols.original]` before touching the field). Rejected because it spreads Cordis proxy mechanics into product code that has no other reason to know about them, and it would have to be repeated in every method that touches private state.

**Drop the memo and rebuild the roster per call.** Rejected because the roster subscribes to the slot registry; a fresh snapshot per read would multiply subscriptions and break identity comparisons in the chips that hold it.

## Consequences

The composer tool roster is reachable from any plugin again, and the Web boot page loads with the composer-tool chips registered. The class gives up compile-time enforcement of the field's privacy at the JS level in exchange for a service face that behaves the same through `ctx` as it does on the instance.

`packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` reads the roster through an extended context — the same path production uses — and asserts one memoized snapshot. That test reproduces the original `TypeError` against the pre-fix field and passes against the current one, so the regression cannot return unnoticed through a mocked service.
