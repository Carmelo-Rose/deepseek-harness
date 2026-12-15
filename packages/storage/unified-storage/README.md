---
description: "Opt-in public catalogs and tenant SQLite query facilities for a single DSH service machine."
kind: "package-reference"
---

# @deepseek-ai/dsh-unified-storage

English | [中文](README.zh.md)

## Summary

The public profile publishes immutable SQLite catalogs and owns the Redis connection. The tenant profile mounts `ctx.storage.form('query')` and `ctx.unifiedStorage` for the media library and [product pipeline](../../media/product-pipeline/README.md). Both remain optional. See the [deployment guide](../../../docs/user/unified-storage.md).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

## Use this package

The gateway supplies one account incarnation per tenant process. Configure shared and private roots in the service policy. A missing grant, unavailable policy or mismatched source kind rejects the read. An explicitly private root returns `undefined` from catalog methods so its business plugin can use local files. A failed public lookup never requests that fallback.

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-unified-storage'

async function firstPage(ctx: Context, sourceRoot: string): Promise<void> {
  const page = await ctx.get('unifiedStorage')?.products(sourceRoot, { query: '23', limit: 80 })
  void page
}
```

Pass an opaque cursor back with the same filters. Restart from the first page after an access change or a new generation. A record path does not authorize file access. A consumer must check the configured root, path containment, actual file and current business permissions before serving content or executing a job.

## Understand the implementation

[Publication](src/publisher.ts) writes a separate generation and verifies it before replacing the pointer. The [worker](src/worker.ts) indexes pairs of characters, checks the original substring, and orders equal timestamps by a stable per-directory rank. A file event can limit scanning to affected branches. Scheduled reconciliation covers missing events. The previous generation remains available for readers.

If the share rejects directory notifications, the overview reports degraded operation. The publisher retries the watcher after `retrySeconds` and continues periodic scans at `reconcileSeconds`. Use a manual refresh when a change must become visible sooner.

When the publisher allows reuse, each tenant can keep up to four public metadata pages for one second, with a combined limit of 128 KiB of serialized data. Each lookup checks the live grant, credential and published generation. Clearing Redis does not immediately discard these short-lived copies. Redis statistics exclude local hits.

The [tenant service](src/tenant.ts) rechecks policy around reads. Redis holds bounded, expiring pages under digests. Only the public instance can populate the global partition. Private entries include the tenant, policy and committed dataset revision. A cache failure leaves the authoritative read available. [Management state](src/control.ts) and [legacy write history](src/journal.ts) use separate durable databases. An uncertain JSON write quarantines the unit until reopening reconciles the actual files.

Video covers and their duration files share the tenant [preview cache](src/preview-files.ts) quota. The storage manager counts and clears both file types.

Shared media scans fingerprint device, file number, size, modification time and change time. Existing catalogs stay readable until the next media scan publishes a new snapshot with file revisions.

Product-original manifests are loaded only for a requested directory through a consumer callback that validates its current paths and files. The tenant keeps at most 128 manifests or 1 MiB for 10 seconds, keyed by the live grant, tenant credential, absolute directory and caller-supplied directory identity. A changed directory identity invalidates the entry. A detected file version mismatch discards the directory’s cached listings and detaches pending scans. A manual refresh bypasses the cache, and an older in-flight load cannot replace the refreshed result. The callback is not run for explicitly private roots, where the consumer may read locally. The consumer still authorizes each file read. The short TTL limits stale listings when filesystem notifications lag; this cache never scans the source tree in bulk.

A products source can restrict indexing to `productFolders`, a nonempty list of relative paths separated by forward slashes. Full scans and incremental refreshes skip unrelated folders. Changing the list creates a new index generation.

Each tenant retains at most one validated public template catalog of up to 1 MiB in memory. Every lookup checks the permission revision and published generation. Labels and usage counts are added outside this cache.

<a id="model-experience"></a>

## Model Experience

None, as the service publishes catalogs and serves host-side queries without registering tools, prompts, session events, or model messages.

#### KV Cache effect

Independent of live requests: catalog publication and tenant query pages stay on the host and never enter a provider request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the package cannot do. They are current package constraints, not a task backlog.

- **One publisher per account** — each deployment runs one trusted writer process; filesystem isolation is a deployment responsibility.
- **Caches are estimated and process-local** — entry accounting includes a fixed allowance per row, Redis statistics exclude in-process hits, and overview latency counters are not benchmark results.
- **Cutover evidence stays outside this package** — capacity planning, crash recovery, and production migration require separate operational validation.

<a id="dev-note"></a>

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
