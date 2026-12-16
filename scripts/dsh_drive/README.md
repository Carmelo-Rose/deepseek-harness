---
kind: tutorial
description: "Configure encrypted DSH Google Drive backup, offline queues, status alerts, and isolated restore around local data on the service machine."
---

# DSH Google Drive backup

English | [中文](README.zh.md)

The first phase treats tenant data and unified storage on the service machine as authoritative; Google Drive stores only an additional backup. The CLI defaults to `mode: backup`, never reads, creates, binds, or syncs public media roots, does not modify media-library sources, and never deletes local originals or historical cloud versions.

## Table of Contents

- [Backup scope and local media sources](#backup-scope-and-local-media-sources)
- [Service machine configuration](#service-machine-configuration)
- [Developer machine one-way backup](#developer-machine-one-way-backup)
- [Initialization and keys](#initialization-and-keys)
- [Run, pause, and status](#run-pause-and-status)
- [Isolated restore](#isolated-restore)
- [Optional public media sync](#optional-public-media-sync)
- [Limitations](#limitations)

<a id="backup-scope-and-local-media-sources"></a>

## Backup scope and local media sources

`D:/DSH-Data/tenants` and `D:/DSH-Storage/data/production` on the service machine are the designated archive sources. The scanner records regular files and directories in each tenant directory, including root-level files and historical business directories; ordinary attachments keep their original file format on restore, while databases and sensitive manifests are encrypted in Drive. The first phase has no automatic cleanup: local originals and Drive versions are both retained. See [archive scope, encryption, and version behavior](ARCHIVE.md) for details.

The backup CLI does not change DSH local media sources. `media-library.sharedRoots` remains a process-level local readonly source; keep or configure it only in authorized tenant processes, and never point it at a Drive mount directory. Unauthorized tenant processes must not configure that entry:

```yaml
- id: media-library
  config:
    sharedRoots:
      - id: public-media
        label: DSH public media
        path: D:/DSH/media-library/public
        defaultRole: general
```

Existing unified storage authorization remains controlled per account by `policy.json`; the backup CLI neither reads nor modifies that policy. Sources only declare authorizable local media directories, and tenant entries then authorize them per account:

```json
{
  "revision": 1,
  "sources": [
    {"id": "public-media", "kind": "media", "root": "D:/DSH/media-library/public"}
  ],
  "tenants": [
    {"id": "example-principal-a", "sources": ["public-media"], "privateRoots": []}
  ]
}
```

Do not list attachments, sessions, or other tenant-private data directories as shared media sources. Older deployments rely on process-level configuration and ACLs; never infer that scope from a tenant name alone.

<a id="service-machine-configuration"></a>

## Service machine configuration

Copy [config.example.json](config.example.json) into a protected operations directory on the machine and fill in the OAuth client and absolute paths. The default configuration has no `public` field. `state_dir`, the credentials directory, and the archive sources must be separate from one another and must not reside on drive P: or under symlinks or junctions.

Leave the service machine archive root `archive.root_id` empty initially; `init` creates a separate archive folder under My Drive. Each machine uses its own archive root and `state_dir`; do not let a developer machine and the service machine update the same encrypted manifest concurrently.

<a id="developer-machine-one-way-backup"></a>

## Developer machine one-way backup

Private directories to back up from a developer machine must be added individually to `archive.developer_roots`, for example:

```json
"developer_roots": [
  {"name": "design-assets", "path": "C:/Users/example/Pictures/DSH-private-assets"}
]
```

They are backed up only one way from the local machine to that machine's own `archive.root_id`. Private directories must not appear in service machine configuration and must not overlap tenant sources, unified storage sources, state directories, or OAuth credentials directories. Do not add drive P: or demo directories as sources.

<a id="initialization-and-keys"></a>

## Initialization and keys

After the existing archive sources are ready on the service machine or developer machine, install dependencies and explicitly run `init`:

```powershell
python -m pip install -r scripts/dsh_drive/requirements.txt
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json init
```

`init` performs desktop OAuth and only creates and verifies that machine's `archive.root_id`. It does not require `public` configuration, does not create public media roots, and does not write local source markers. OAuth uses only `drive.file`; sharing folders between different Google users requires a Google Picker-compatible application to grant that OAuth application access first. See [authorization and Drive permission scope](AUTH.md).

Generate a 32-byte hexadecimal archive key once during initial setup, and save the output in a protected local key manager:

```powershell
python -c "import secrets; print(secrets.token_hex(32))"
```

Inject the same value from the local key manager into `DSH_ARCHIVE_KEY` on every run. Never regenerate the key, and never put it in JSON, command-line arguments, or the repository. Token encryption uses a separate `DSH_DRIVE_TOKEN_KEY`; both keys stay only in the environment or a local key manager.

<a id="run-pause-and-status"></a>

## Run, pause, and status

`once` runs one archive round; `run` continuously scans and uploads the queue. While offline, local scanning and queue state are still saved, and the next round keeps retrying. Archive failures or unavailable Drive keep local queued items and show them in status and alerts. Local files on the service machine remain the authoritative originals; the CLI never unpublishes or recycles sources.

```powershell
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json once
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json run
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json pause
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json resume
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json status
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json alerts
```

The pause marker persists in `state_dir`; it stays paused across service restarts and continues after `resume`. Status and alerts only read the local archive database and do not contact Drive. Backup, restore, and explicit sync share `state_dir/drive-ops.lock` to prevent concurrent rewrites of the archive manifest or files.

<a id="isolated-restore"></a>

## Isolated restore

Only an explicit `restore` downloads archive content from Drive. Restore requires a new empty directory and must be separate from tenant and unified storage sources, developer machine sources, state, and OAuth credentials directories; it writes only an isolated copy, does not import into DSH, and does not overwrite service machine originals.

```powershell
New-Item -ItemType Directory -Force D:\DSH-Data\recovery\drive-restore
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json restore --destination D:\DSH-Data\recovery\drive-restore
```

If restore is interrupted, inspect the output directory and `ARCHIVE-RESTORE-INCOMPLETE.json`, then restore again into a new empty directory. See [archive notes](ARCHIVE.md#restore) for the complete restore semantics.

<a id="optional-public-media-sync"></a>

## Optional public media sync

Two-way sync for public media remains an explicit optional mode: set the top-level `mode` to `sync` and supply a separate `public` configuration. When `mode` is unset, the CLI always treats the run as backup mode; a backup configuration that still includes a `public` field is rejected. The default backup example on the service machine does not sync Drive content into media-library and does not change local media sources.

<a id="limitations"></a>

## Limitations

The CLI requires Python 3.11 or newer. The archiver rejects drive P:, symlinks, and junctions, and sources and state directories must not overlap. Sensitive objects and manifests are encrypted in Google Drive while some ordinary files keep their original format; losing the archive key prevents complete restoration. Drive backup is an additional copy of local data; it does not replace local service machine data or change tenant authorization in the application.
