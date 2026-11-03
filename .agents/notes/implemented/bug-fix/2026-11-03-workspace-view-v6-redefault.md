# Agent Note: Workspace view key bump re-applies the recency default

Status: implemented

English | [中文](2026-11-03-workspace-view-v6-redefault.zh.md)

## Problem

The Session list defaults to Last updated. An August 2026 change set that mode as the initial value of `orderBy` and left the persist key at `dsh.workspace.view.v5`. The store engine rehydrates the whole persisted blob over `init`, and the resolved key is the storage identity, so a browser that had already written a v5 entry kept its stored mode and never read the new default. The shipped default reached only fresh browsers, and no later change to a default can reach stored browsers while the key stays.

## Decision

`createWorkspaceViewStore` persists under `dsh.workspace.view.v6` and seeds `init` from the v5 blob while no v6 write exists. The migration re-decides `orderBy` alone to `updated`; `groupBy`, `groupExpansion`, `sessionOrderByAccount`, and `archivedFilter` carry over, so a later Manual pick restores the saved positions instead of the chronological order the browser last showed.

A missing, unreadable, or unparseable v5 blob yields the plain defaults after one `console.error` line. That is the engine's own rehydration posture: `attachPersistence` reads `localStorage`, replaces state with the parsed value, and on failure logs and keeps `init`. The legacy read adds no schema validation because the write path stores the store snapshot itself and the engine has never validated it.

## Alternatives considered

**Rewrite the stored mode under the same v5 key.** `defineStore` accepts an `init` value and a key name and offers no migration hook, so a fixup would have to mutate `localStorage` from outside the store that owns it. It also overwrites the user's only stored view record with a derived value, which cannot be undone if the migration is wrong. Rejected.

**Keep v5 and let stored browsers stay on Manual.** This leaves the default a fresh-browser-only fact, splits the population across two modes with no convergence path, and repeats for every future default change. Rejected.

**Reset the whole view, including saved sequences.** Saved positions are unaffected by the mode choice and a Manual pick reads them back. Discarding them would lose layout the user arranged for a decision about which mode opens by default. Rejected.

## Consequences

- An existing browser that had chosen Manual shows Last updated once and keeps its sequences; a browser with no stored entry is unchanged.
- The v5 blob stays in `localStorage` and is never read again once a v6 write exists. No path deletes it, and the v6 read is the engine's, not the migration's.
- The legacy read runs on every store creation until a view change produces a v6 write, so a browser that never changes a view setting keeps re-deriving the same migrated state. The result is idempotent, and the comment's "once" describes the effect on state, not the number of reads.
- No `docs/upgrade-guide` entry: that scope enumerates Session logs, SQLite stores, and user data directories, and browser `localStorage` is none of them. [packages/client/ui-workspace/README.md](../../../../packages/client/ui-workspace/README.md) owns the user-visible behavior in both languages.
- [`workspace-browser.client.spec.tsx`](../../../../packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx) pins the migrated mode with carried sequences, the unparseable-blob fallback with its error line, and Manual surviving the next mount after a post-migration pick.
