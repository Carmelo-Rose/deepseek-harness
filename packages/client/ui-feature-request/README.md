---
description: "Hosted Web feature requests submitted directly to the project GitHub Issues through authenticated server routes."
kind: "package-reference"
---

# ui-feature-request

English | [中文](README.zh.md)

## Summary

Hosted Web users can open **Request a feature** at the sidebar foot, enter a title and description, and create an Issue in the server-configured repository with its configured label (default `用户需求`). The server enforces authentication, source checks, input limits, shared admission limits, and duplicate suppression. Failed submissions retain their drafts; uncertain writes require checking GitHub before another submission. The entry stays hidden without explicit opt-in and an available server credential.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The Web bundle mounts this plugin with `enabled: false`; Desktop does not mount it. Before deployment, the service administrator must select an existing authorized credential through the normal [Credentials provider](../../credentials/credentials/README.md), configure its reference and target repository, and apply an explicit hosted-Web patch. The credential needs Issue-writing access only to that repository; this plugin neither creates credentials nor expands access. The browser never receives its value or reference name. The configured `issueLabel` must already exist in the target repository; this plugin does not create labels or check their existence through a separate API call.

```yaml
- id: ui-feature-request
  config:
    enabled: true
    repository: Carmelo-Rose/deepseek-harness
    issueLabel: 用户需求
    credentialRef: GITHUB_FEATURE_REQUEST_TOKEN
    titleLimit: 200
    descriptionLimit: 10000
    timeoutMs: 15000
    rateWindowMs: 60000
    maxSubmissions: 3
    dedupeMs: 3600000
    maxRecords: 1000
```

Pass the patch with `dsh web --patch <path>`. Preserve the deployment's existing Connection authentication and `trustedHosts` configuration. Missing opt-in or an unresolved credential produces `enabled: false` from the availability route and refuses new writes. `repository` defaults to `Carmelo-Rose/deepseek-harness` and accepts an `owner/repository` name, never a URL or browser override. `issueLabel` defaults to `用户需求`, accepts 1–50 UTF-16 code units, and rejects control characters or surrounding whitespace. Invalid repository, label, or credential reference names fail configuration validation. This repository change does not configure a real credential or deploy the feature.

The entered title and description go directly to the project's GitHub Issues, where public repository contents are visible to everyone; each field carries a localized placeholder example. Nothing is attached automatically: no Session, logs, directory, identity, or files. It accepts no attachments or review step. The icon-only collapsed entry retains its accessible name and Tooltip; the shared Modal portals outside the sidebar and scrolls within the viewport. Closing the form and changing sidebar width retain the page-memory draft.

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Explicit hosted-Web opt-in |
| `repository` | `Carmelo-Rose/deepseek-harness` | Server-owned destination |
| `issueLabel` | `用户需求` | Existing target-repository label |
| `credentialRef` | None | Existing server credential reference |

See the [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-client-ui-feature-request) for all accepted fields.

For an unknown write or conflicting request, check the project GitHub Issues, select the acknowledgement, and click **Resume editing**. Recovery retains the content and clears the browser request id without submitting or retrying. Continue only for an explicitly new request; identical content with an unknown write remains deduplicated on the server.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host registers `/api/feature-requests/availability` and `/api/feature-requests/submit` through [Connection](../connection/README.md). Its physical HTTP carrier applies the existing authentication and Host/Origin checks before route dispatch. Requests speak for the deployment's single operator; no multi-tenant identity is inferred. Browser URLs are relative to the application directory for proxy mounts.

The POST accepts exactly `id`, `title`, and `description`. It rejects blank fields, extra metadata, malformed UUIDs, title line breaks, NULs, inputs exceeding configured UTF-16 lengths, and bodies exceeding 128 KiB. Credential resolution occurs per operation. Only `{ title, body: description, labels: [issueLabel] }` goes to the fixed GitHub API origin, with the destination and label taken exclusively from server configuration; redirects are rejected, no GitHub write is automatically retried, and neither credentials nor upstream error bodies are logged or returned.

New submissions share a deployment-wide rate window. Pending requests and completed successes with the same id or exact content share one upstream result. Reusing an accepted id with changed content returns `conflict`. Exact-content success deduplication lasts `dedupeMs`; successful ids remain until plugin unload, so a same-id retry reads the original result even after that window expires. Known rejections permit retry within the admission limit. `maxRecords` bounds all retained ids, including successes, and rejects new ids at capacity instead of evicting successful records. An uncertain write remains reserved throughout this plugin's life, including after ordinary deduplication retention expires.

A confirmed GitHub `201` with a valid Issue number displays success and a canonical project link. Known rejections preserve editable content. A lost browser response preserves the original content/id and allows only an identical recovery request. Timeouts, network errors, GitHub `5xx`, redirects, and malformed success responses have unknown write status: the UI retains the draft, prevents another submission until explicit reconciliation, and directs the user to check GitHub. The upstream operation continues through a browser disconnect so a recovered identical request can observe its result; plugin teardown stops admission, aborts active writes, and awaits settlement.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Connection](../connection/README.md): authentication and source checks.
- [Credentials](../../credentials/credentials/README.md): server credential references.
- [Web bundle](../../bundle/web-app/README.md): application composition and patches.

-----

<a id="model-experience"></a>
## Model Experience

None, as this plugin submits only explicitly entered product requests to GitHub and registers no model-facing content.

#### KV Cache effect

None; it contributes no model request, tool, prompt, or Session event.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

This entry has the following deployment and recovery limits.

- Admission and deduplication are in memory and scoped to one service process. Run one instance for this entry; multiple replicas and restarts do not share its records. Before restarting after an uncertain write, the administrator must reconcile the target GitHub Issues. Cross-process or durable idempotency is not provided by the GitHub Issue-create API or this plugin.

- Successful ids are not released in this process. At `maxRecords`, the administrator must reconcile target Issues before planning deactivation or restart; restarting loses prior idempotency records.

- Drafts survive form closure, failures, and sidebar remounts while this page and plugin remain active; page reload or plugin replacement discards them. Changing server configuration or credential presence requires reopening the page if the entry was previously hidden. Opening an available form rechecks availability. Real GitHub writes require separately authorized integration testing; the regression fixtures use mock responses only.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
