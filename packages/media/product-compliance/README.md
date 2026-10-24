---
description: "Inspect product copy, images and Taobao listings against the MINISO content checklist, retaining evidence and explicit unchecked content."
kind: "package-reference"
---

# @deepseek-ai/dsh-product-compliance

English | [中文](README.zh.md)

## Summary

Check batches of product materials or Taobao/Tmall listings and retain a report with the original evidence. MINISO and 名创优品 are allowed house-brand names; other content rules still apply. Evidence-backed vulgar promotion can be reported as an issue; missing endorsement authorization remains pending verification. Missing price, approval, parameter or authorization records remain pending verification. Inspection never changes the source material or the listing.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

Mount the service with its [Web overlay](../../../apps/cli/config/examples/product-compliance.cordis.yml). The [user guide](../../../docs/user/guide/product-compliance.md) covers direct composer submission and reports. Existing Agent, attachment, jobs and storage-domain services are required; the optional tool and UI packages use this same service. The receiving Agent needs one tool-jobs controller; shipped Web presets already provide it. Avoid mounting a second controller on the Host, which duplicates completion notices.

| Field | Default | Meaning |
|---|---|---|
| `roots` | `[]` | Stable source ids and labels with private Host directory paths; unavailable drives do not block activation. |
| `visionBaseUrl` | `https://api.deepseek.com` | OpenAI-compatible endpoint; `/chat/completions` is appended. |
| `visionModel` | `deepseek-flash` | Model used for image recognition and contextual assessment. |
| `visionApiKeyEnv` | `DEEPSEEK_API_KEY` | Credential reference resolved through the configured credential provider, or environment when none is mounted. |
| `visionDisableThinking` | `false` | Sends `thinking:{type:'disabled'}` so a reasoning model cannot spend the whole answer budget thinking. |
| `browserCdpUrl` | omitted | DevTools URL of the one logged-in Chrome shared by every tenant; preferred over a private profile. |
| `browserProfileDir` | omitted | Absolute, tenant-private directory reserved for the fallback inspection browser. |
| `browserAllowFakeIp` | `false` | Accept a TUN proxy's fake-ip DNS answers (`198.18.0.0/15`) for allow-listed Taobao hosts. |
| `browserDnsServers` | `[]` | Optional DNS server IPs for Taobao requests. Configured servers resolve IPv4 A records for each request; an empty list uses the operating-system resolver. Public-address checks and per-request address pinning still apply. This setting does not change system DNS or proxy configuration. |
| `limits` | Loader defaults | Bounded files, products, bytes, text, pixels and overlapping image tiles. |

See the generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-product-compliance) for all fields. Submit a `links` source for a link batch or a `materials` source for copy and uploaded files. A `materials` request with `grouping: 'single'` keeps all files, expanded ZIP contents, and copy in one product. The direct UI always uses that grouping, treats URLs beside attachments as copy, and does not expose configured `roots`; drive requests remain available to other Host clients and tools.

The Host canonicalizes every `links` item with the existing Taobao and Tmall policy before it creates a report or starts a browser context. Direct product URLs and recognized `m.tb.cn`, `e.tb.cn`, and `s.click.taobao.com` share links are accepted. One invalid or non-Taobao URL rejects the complete request with `product-compliance/invalid-link`; no failure report is created.

Every Remote operation is Agent-scoped. Upload receipts and Session attachments are resolved only under that receiving Agent; report and evidence reads additionally require the report's original Session. A direct request supplies `userText` to retain its original text and resolved attachments as a user message after job admission, before the visible report card; omitting it creates no additional user message. This records input without starting a conversation-model turn. Unnamed Session images receive a safe display filename while retaining their attachment identity. Material paths stay relative; duplicate or unsafe paths and configured file, byte, product, text, and pixel limits are rejected before inspection.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Uploads, safe ZIP expansion and read-only source snapshots share one material parser. Raw source files and model image tiles are immutable attachments. Link admission uses the same canonicalizer as collection, so validation finishes before report persistence and browser acquisition. Recognition is reused within one batch; each product receives its own contextual assessment. Reports live in the `product_compliance` storage domain. Exact model inputs are flushed to the Session before transmission, and original responses are retained separately. When `visionDisableThinking` is enabled, the recorded input includes the same thinking option sent to the provider. Reports without a live execution or admission appear interrupted, including after storage recovers; continuation checks unfinished products without replacing committed results. Cancellation during admission prevents the background job from starting.

Report publications retain batch counts and per-product names, lifecycle states, issue counts, confirmation counts and available failure reasons. Empty internal-record placeholders do not count as confirmations. Earlier publications may omit the per-product summaries; readers retain their batch summary without inferring a clean result. Inspection jobs retain ownership, progress and cancellation but suppress model completion notices, including after continuation. Completion updates the saved report and card without injecting a message or waking the conversation model; a user-requested follow-up reads the retained report.

The shared Chrome keeps login state for every tenant; without `browserCdpUrl`, a tenant-private persistent profile is used instead. Capture excludes account, contact and shop-promotion fields. Only one report or the sign-in window navigates and accepts input at a time. A batch that pauses for Taobao verification releases the browser: `productCompliance/account` reports whether the shared account is signed in, and the login window opened outside a report lets the operator scan in; the batch then resumes. Manual login uses transient binary frames and enumerated input operations; passwords, verification codes, cookies and login screenshots are excluded from inspection events, attachments and reports. Source navigation and browser downloads reject private-network destinations.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Media subsystem](../../../docs/subsystems/media.md) — owning package family.
- [Inspection tools](../tool-product-compliance/README.md) — submission and follow-up queries.
- [Inspection UI](../ui-product-compliance/README.md) — intake, evidence and login controls.
- [Background jobs](../../jobs/jobs/README.md) — progress, cancellation and ownership.
- [Shared Taobao browser](../../../.agents/notes/implemented/architecture/2026-10-23-product-compliance-shared-taobao-browser.md) — why every tenant uses one logged-in Chrome.

<a id="model-experience"></a>
## Model Experience

### External inspection requests

#### What the model sees

The configured inspection model receives versioned content rules and only the selected product text or image tiles. Its OpenAI-compatible endpoint must support JSON-object response mode, which is retained in the input audit. `visionDisableThinking` adds a recorded provider option to disable reasoning when enabled. Recognition can retain text observations with original-image coordinates; text quotes are checked against their source lines with newlines preserved across adjacent TXT/MD lines, and missing business records use no asset citation. Invalid replies and ungrounded evidence remain unchecked. `productCompliance/model-input` and `productCompliance/model-output` retain those external exchanges; they do not become ordinary conversation messages. Login interactions never enter these requests. Direct UI submission does not invoke the main conversation model; conversational callers can start inspection and read saved results through the [inspection tools](../../../docs/tool-catalog.md#deepseek-aidsh-tool-product-compliance).

#### Token effect

Image recognition and per-product assessment incur separate model calls. Repeated images in one batch reuse recognition; product-specific assessment remains separate.

#### KV Cache effect

Rule instructions stay stable within one recorded rule version. Product text, recognition results and image tiles vary between requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Images, TXT, Markdown, CSV, TSV, XLSX, and ZIP are inspected. Word, PDF, legacy XLS and unsupported spreadsheet content are not inspected; their absence is reported explicitly.
- Real Taobao login, company-network access, mapped-drive permissions, and large-folder intake require acceptance on the target service machine. A restricted or incomplete listing never receives a complete-coverage result.
- The initial engine uses direct vision rather than the service machine's OCR. Logo standards and internal approval or authorization records must be supplied separately for definitive verification.
- Browser profiles are tenant-private deployment data. Do not point multiple tenant Hosts at one profile or place profiles inside release directories.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Local fixture tests exercise real Loader composition and Chromium with synthetic platform responses; they do not establish real Taobao availability.

</details>
