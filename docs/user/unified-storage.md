---
description: "Prepare a public catalog profile and opt in selected DSH tenants on a single service machine."
kind: "user-guide"
---

# Configure unified storage

English | [中文](unified-storage.zh.md)

## Summary

Use a separate Harness home for the public service. Keep the running SQLite files on a persistent local disk. Only the configured source directories may be network shares. Leave the gateway integration disabled on existing deployments until isolation and recovery have been rehearsed.

## Table of Contents

- [Prepare the service](#prepare-the-service)
- [Connect tenants](#connect-tenants)
- [Migrate a dataset](#migrate-a-dataset)
- [Recover service](#recover-service)

## Prepare the service

Install the matching DSH build with the [storage plugin](../../packages/storage/unified-storage/README.md). Copy the [profile directory](../../packages/storage/unified-storage/profile/) to `$DSH_HOME/profiles/storage-public`. Set `DSH_UNIFIED_ROOT` to an absolute local directory and `DSH_UNIFIED_ENV` to the deployment name, which defaults to `production`. Place [policy.json](../../packages/storage/unified-storage/policy.example.json) under that environment directory. Replace the sample IDs with the gateway's immutable `sessionPrincipalId` values. List every tenant's grants and private roots. Publish changes by atomically replacing the policy and incrementing its revision.

Give only the gateway and the publisher access to a file containing a random bearer token of at least 32 characters. Set `DSH_UNIFIED_TOKEN_FILE` to that file. Restrict direct access to the control database, each tenant directory and published snapshots with operating-system permissions. Do not enable untrusted tenant processes under the same account if they can read another tenant's data or the gateway secret.

For Windows, provision a dedicated local Redis service in a managed Linux VM or container. Bind its forwarded port to loopback only. Configure an ACL for the publisher's `dsh:*` keys, script execution and the string, hash and sorted-set operations used by the [cache](../../packages/storage/unified-storage/src/cache.ts). Set `DSH_UNIFIED_REDIS_USER` and `DSH_UNIFIED_REDIS_PASSWORD` only on the publisher. Use a server memory limit with headroom beyond the application quota and disable independent key eviction to preserve the accounting data. Redis can remain offline during the initial isolated exercise.

```powershell
$env:DSH_HOME = 'D:\DSH\publisher'
$env:DSH_UNIFIED_ROOT = 'D:\DSH\storage'
$env:DSH_UNIFIED_ENV = 'staging'
$env:DSH_UNIFIED_TOKEN_FILE = 'D:\DSH\secrets\storage.token'
pnpm dsh --profile storage-public
```

Use source kind `products` for product folders containing `原图`, `browse` for directory navigation, and `media` for a shared media tree. Register the private output root separately in `privateRoots`. Never list a tenant output tree under a public source. The tenant stores media, jobs, legacy history and derived manifests under distinct files in its principal-specific directory. Set `DSH_UNIFIED_REDIS_DISABLED=1` on the publisher for an isolated disk-only exercise.

For shared templates, install the matching product pipeline plugin in the public profile and append `--patch apps/cli/config/examples/unified-storage-templates.patch.yml`. Declare the root with kind `templates`. This uses the product validator without review selections or tenant name overrides.

## Connect tenants

Set the Baoluo gateway's `unifiedStorage.enabled`, `root`, `environment`, `tokenFile`, `url` and `tenantPatch`. The default URL is `http://127.0.0.1:9487`. Set `DSH_UNIFIED_PORT` on the publisher if it changes. Point the gateway at the [tenant patch](../../apps/cli/config/examples/unified-storage-tenant.patch.yml). It replaces the standard JSON domain configuration. Preserve any existing custom domain routes when composing a different profile.

A tenant can read a public source only when its current grant lists that source. Configured private roots retain their own directory rules. Use separate accounts for testing duplicate local IDs, revoke one grant while the cache is warm and confirm that the next read is denied. The storage page is available to authenticated Baoluo administrators. Tenant tokens cannot call its management routes.

## Migrate a dataset

Keep the original attachments, output files and Session history in place. In **Storage management → Data migration**, select one tenant and either `media` or `jobs`. Start the copy, inspect its checkpoint, and verify the final records. A backup, an affirmative verification and a successful rollback rehearsal are required. Before production, use an isolated copy for the rehearsal. Add the dataset to that test principal's `rehearsed` list only in the isolated policy to exercise the switch. Confirm that rollback preserves writes made after the switch and never repeats paid work. Record the result before explicitly permitting the corresponding production tenant. Production deployment requires separate approval.

## Recover service

On source failure, keep the last validated snapshot and restore connectivity before refreshing. When a write outcome is unknown, stop the affected writer, preserve its database and journals and inspect the durable selection before retrying. Reopening the JSON unit reconciles pending legacy writes. Never switch by replacing a live database with an earlier backup. Tenant cache cleanup removes the selected Redis entries and disposable preview files. It leaves authoritative files and migration history in place.
