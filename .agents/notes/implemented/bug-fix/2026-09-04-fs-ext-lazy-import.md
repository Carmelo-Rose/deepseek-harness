# Agent Note: lazy fs-ext import keeps the session lease loadable on Windows

Status: implemented

English | [中文](2026-09-04-fs-ext-lazy-import.zh.md)

## Problem

`packages/session/session-persistence-jsonl/src/lease.ts` statically imported `fs-ext` at module scope, and `fs-ext` is a node-gyp-compiled native dependency with no prebuilt binary. `lease.ts` only calls it on the POSIX lock branch — Windows holds a named kernel semaphore instead — but the top-level import forced Node to load the native binding on every platform, so on a machine without a working node-gyp toolchain for `fs-ext` the whole persistence package failed to load even though the dependency is never used there. A Windows install could thus fail at module load for a lock path it never exercises.

## Decision

`flockAsync` imports `fs-ext` lazily on first call: the module-scope value import became a type-only import, and the function resolves the runtime binding with `await import('fs-ext')` before creating its promise face. The module now loads on every platform without resolving `fs-ext`'s native binding, and the binding loads only on the POSIX branch that actually calls it. The [session write lease](../../implemented/feature/2026-08-31-cross-process-session-write-lease.md) note owns the lock design; this note records the load-mechanism change.

## Alternatives considered

**Build `fs-ext` on every machine.** `fs-ext` has no prebuilt binary, so a machine without the node-gyp toolchain would compile it during install — the same failure moved from module load to install time, on a platform that never calls it.

**Make `fs-ext` optional with a module-scope guard.** Optional-dependency semantics and `verify-optional-dependency-imports` both reject a module-scope load; the change keeps `fs-ext` a regular dependency and defers the load to the call site instead.

**Branch the import on `process.platform` at module scope.** Any module-scope branch still executes during load; only a deferred import inside the POSIX call path keeps the binding off other platforms entirely.

## Consequences

The Windows and other non-POSIX load paths no longer depend on `fs-ext`'s native binding: the package loads on machines where `fs-ext` cannot be compiled, and the POSIX lock branch still resolves the pinned dependency at first use. The cost is one awaited dynamic import on the POSIX path and a type-only static import. The lease unit suites still mock `fs-ext` and pass on Windows unchanged, which is the load path this change repairs.
