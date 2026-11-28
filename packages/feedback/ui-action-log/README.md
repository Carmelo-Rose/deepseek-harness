---
description: "Host plugin that appends catalogued interface clicks to storages/ui_actions.jsonl under the harness home."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-action-log

English | [中文](README.zh.md)

Records one explicit interface click as one JSON line in `<DSH home>/storages/ui_actions.jsonl`. The file sits beside `feedback_ledger.jsonl`. A deployment can read it without starting this backend. Nothing in the file is a Session event, a model input, or an external telemetry export.

## Summary

Buttons call `createUiActionRecorder` and then `recordUiAction(plugin, action, target?)`. The browser sends that request to the `uiActionLog` Remote. This plugin validates it against the committed catalog and appends one line, or drops the request. A write failure does not reject the Remote call.

## Table of Contents

- [Composition](#composition)
- [Line format](#line-format)
- [Catalog](#catalog)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="composition"></a>
## Composition

Mount the plugin on the web profile. The web bundle row is `ui-action-log`. The log path is `<DSH home>/storages/ui_actions.jsonl`; it is not a config field. For a gateway tenant that path is `<tenantRoot>/<login>/storages/ui_actions.jsonl`. The line does not contain the login name.

```yaml
- id: ui-action-log
  name: '@deepseek-ai/dsh-ui-action-log'
```

The browser helper lives at `@deepseek-ai/dsh-ui-action-log/src/record.ts`. `createUiActionRecorder` binds the Remote `record` method. `uiActionSender` returns a resolved promise when that namespace is absent. Neither function throws to the click handler.

New directories use POSIX mode 0700. A new log file uses 0600. Existing permissions are left unchanged. Appends in one process run one after another. Unmounting stops new requests and waits for a write already queued.

-----

<a id="line-format"></a>
## Line format

Each line is one UTF-8 JSON object and ends with a newline. The only fields are `v`, `at`, `plugin`, `action`, and optional `target`.

```json
{"v":1,"at":1731600000000,"plugin":"image2","action":"retry","target":"job_abc"}
```

| Field | Rule |
|---|---|
| `v` | Always `1`. |
| `at` | Event time in Unix milliseconds. The request may supply it; otherwise the backend clock is used. |
| `plugin` | Stable feature id from the catalog, never an npm package name. |
| `action` | Stable action id from the catalog, lowercase kebab-case. |
| `target` | Optional short task or image id. Characters are `[A-Za-z0-9_.:-]`, at most 64. |

A request is not written when the pair is absent from the catalog, a field is invalid, `target` is present but illegal, or the newline-terminated line would exceed 512 bytes. Historical lines are never rewritten.

-----

<a id="catalog"></a>
## Catalog

The allowlist is `packages/feedback/ui-action-log/ui-action-catalog.json`. The plugin loads that file from the package at startup. The same path is the Chinese display-name source for an admin console: each entry has `plugin`, `pluginLabel`, `action`, and `actionLabel`. A duplicate pair or a file that is not catalog version 1 fails plugin load.

-----

<a id="model-experience"></a>
## Model Experience

None, as the plugin appends catalogued interface clicks to a local file without adding model requests, model context, or Session events.

#### KV Cache effect

None; the plugin never modifies a model request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **One writer per process** — appends are serialized inside one process only; two processes sharing a harness home may interleave lines.
- **No replay** — a failed append is logged at debug and is not retried. The click that sent it is not stored.
- **Catalog is closed** — a plugin or action that is not in `ui-action-catalog.json` is dropped. Adding a button requires a catalog entry in the same change.
- **No retention** — the file only grows. Operators remove or rotate it outside this plugin.

<a id="dev-note"></a>
### Dev Note

The [line tests](tests/line.spec.ts) cover catalog rejection, field checks, and the 512-byte limit. The [append tests](tests/append.spec.ts) cover directory creation, append-only writes, and a failed write that still resolves. The [recorder tests](tests/record.spec.ts) cover one call per gesture.
