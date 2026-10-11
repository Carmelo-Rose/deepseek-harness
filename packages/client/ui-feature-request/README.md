---
description: "Hosted Web feature requests submitted directly to the project GitHub Issues through authenticated server routes."
kind: "client-plugin"
---

# ui-feature-request

English | [中文](README.zh.md)

## Summary

Hosted Web users can open **Request a feature** at the sidebar foot, enter a title and description, and create an Issue directly in `Carmelo-Rose/deepseek-harness`. The server enforces authentication, source checks, input limits, shared admission limits, and duplicate suppression. Failed submissions retain their drafts; uncertain writes require checking GitHub before another submission. The entry stays hidden without explicit opt-in and an available server credential.

## Use this package

The Web bundle mounts this plugin with `enabled: false`; Desktop does not mount it. Before deployment, the service administrator must select an existing authorized credential through the normal [Credentials provider](../../credentials/credentials/README.md), configure its reference, and apply an explicit hosted-Web patch. The credential needs Issue-writing access only to the fixed project repository; this plugin neither creates credentials nor expands access. The browser never receives its value or reference name.

```yaml
- id: ui-feature-request
  config:
    enabled: true
    repository: Carmelo-Rose/deepseek-harness
    credentialRef: GITHUB_FEATURE_REQUEST_TOKEN
    titleLimit: 200
    descriptionLimit: 10000
    timeoutMs: 15000
    rateWindowMs: 60000
    maxSubmissions: 3
    dedupeMs: 3600000
    maxRecords: 1000
```

Pass the patch with `dsh web --patch <path>`. Preserve the deployment's existing Connection authentication and `trustedHosts` configuration. Missing opt-in or an unresolved credential produces `enabled: false` from the availability route and refuses new writes. Invalid reference names or a different repository fail configuration validation. This repository change does not configure a real credential or deploy the feature.

The form states that the entered title and description go directly to the project's GitHub Issues and that public repository contents are public. Nothing is attached automatically: no Session, logs, directory, identity, or files. It accepts no attachments or review step. The icon-only collapsed entry retains its accessible name and Tooltip; the shared Modal portals outside the sidebar and scrolls within the viewport. Closing the form and changing sidebar width retain the page-memory draft.

## Submission and failure behavior

The Host registers `/api/feature-requests/availability` and `/api/feature-requests/submit` through [Connection](../connection/README.md). Its physical HTTP carrier applies the existing authentication and Host/Origin checks before route dispatch. Requests speak for the deployment's single operator; no multi-tenant identity is inferred. Browser URLs are relative to the application directory for proxy mounts.

The POST accepts exactly `id`, `title`, and `description`. It rejects blank fields, extra metadata, malformed UUIDs, title line breaks, NULs, inputs exceeding configured UTF-16 lengths, and bodies exceeding 128 KiB. Credential resolution occurs per operation. Only `{ title, body: description }` goes to the fixed GitHub API origin; redirects are rejected, no GitHub write is automatically retried, and neither credentials nor upstream error bodies are logged or returned.

New submissions share a deployment-wide rate window. Pending requests and completed successes with the same id or exact content share one upstream result. Reusing an accepted id with changed content returns `conflict`. Confirmed successes remain remembered for `dedupeMs`; known rejections permit retry within the admission limit. `maxRecords` bounds remembered ids and fails closed at capacity. An uncertain write remains reserved throughout this plugin's life, including after ordinary deduplication retention expires.

A confirmed GitHub `201` with a valid Issue number displays success and a canonical project link. Known rejections preserve editable content. A lost browser response preserves the original content/id and allows only an identical recovery request. Timeouts, network errors, GitHub `5xx`, redirects, and malformed success responses have unknown write status: the UI retains the draft, prevents another submission, and directs the user to check GitHub. The upstream operation continues through a browser disconnect so a recovered identical request can observe its result; plugin teardown stops admission, aborts active writes, and awaits settlement.

## Model Experience

None, as this plugin submits only explicitly entered product requests to GitHub and registers no model-facing content.

#### KV Cache effect

None; it contributes no model request, tool, prompt, or Session event.

## Known Limitations and Deferred Work

Admission and deduplication are in memory and scoped to one service process. Run one instance for this entry; multiple replicas and restarts do not share its records. Before restarting after an uncertain write, the administrator must reconcile the target GitHub Issues. Cross-process or durable idempotency is not provided by the GitHub Issue-create API or this plugin.

Drafts survive form closure, failures, and sidebar remounts while this page and plugin remain active; page reload or plugin replacement discards them. Changing server configuration or credential presence requires reopening the page if the entry was previously hidden. Opening an available form rechecks availability. Real GitHub writes require separately authorized integration testing; the regression fixtures use mock responses only.
