# Agent Note: Image2 mode store retires its persist key when the shape gains a field

Status: implemented

English | [中文](2026-09-05-image2-mode-persisted-model-key-bump.zh.md)

## Problem

`bc14041054` (feat(media): add image2 subject references and model selection) added a required `model: Image2ModelSelection` field to `Image2ModeState` without changing the store's `persist` key. `dsh-client-store`'s `attachPersistence` loads a persisted blob with `api.setState(JSON.parse(raw) as T, true)` — a whole-value replace, never a merge with `init()` — by deliberate design: the zustand persist middleware's `partialize({ ...get() })` write path explodes primitive-root state (a persisted string draft becomes `{0:'h',1:'e',...}`), so this engine persists whole values and offers no merge-on-load hook.

Any browser Session that had engaged Image2 mode before that commit shipped carries a `dsh.image2.mode.<sessionId>` entry shaped like the old `Image2ModeState` — no `model` field. Reopening that Session and focusing Image2 again rehydrates the old blob as-is; `Image2Chip` then reads `model.model` on `undefined` at its model `QuickMenu`, throwing inside render. The per-entry `SlotErrorBoundary` catches it and blanks that one `conversation.input.left` entry, but every sibling composer-tool chip is already hidden by its own `focusedId !== null && !active` check (another tool holds the row) — so the whole tool row reads as empty. The crash is old-Session-dependent, so it reproduced as intermittent rather than universal.

## Decision

Bump the store's `persist` key to `dsh.image2.mode.v2`. A `v1` blob is simply never looked up again; every Session starts the mode fresh from `init()`, which always carries every current field.

The engine's whole-value persistence is unchanged and stays undocumented-as-mergeable on purpose (see `attachPersistence`'s own comment). A shape change to a persisted `Image2ModeState` — or any other store using this engine — must retire its key the same way; there is no merge path to lean on instead.

## Alternatives considered

**Merge the loaded blob with `init()` inside `createImage2Store`.** Rejected: the engine deliberately persists whole values to avoid the zustand middleware's primitive-corruption bug; adding an ad hoc merge here would special-case one store instead of fixing (or consciously not fixing) the shared contract, and a shallow merge still cannot repair a field whose *type* changed, only one that's *absent*.

**Add a runtime fallback in `Image2Chip` (`model ?? IMAGE2_DEFAULT_MODEL`).** Rejected: `model` is required by `Image2ModeState`, and TypeScript is trusted at that boundary ([AGENTS.md](../../../../AGENTS.md)); the actual boundary needing validation is the persisted-JSON read, not every consumer of the store.

**Add merge-on-load support to `dsh-client-store`'s persistence engine.** Deferred as a bigger, cross-cutting change: it would need an opt-in per store (some stores persist primitive-root values that cannot be merged at all), and no other store in the repository has hit this failure mode yet.

## Consequences

A Session that used Image2 mode before `bc14041054` starts the mode fresh on its next focus — losing only its last-picked template/model/aspect/count, never durable data — instead of crashing the composer tool row. `packages/client/ui-image2/README.md` and its `.zh.md` record the versioned key and why it carries a suffix, so the next field addition to `Image2ModeState` bumps the key deliberately instead of rediscovering this failure.
