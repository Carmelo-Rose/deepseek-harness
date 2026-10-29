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

The gateway model policy can select a Qianwen vision model for new inspections. Reports retain the selected model identity, and resuming requires the current selection to match. The audit input's model URL and disabled-thinking setting reconstruct Qianwen's `enable_thinking: false`; an explicit `thinking` field in an older record takes precedence.

Mount the service with its [Web overlay](../../../apps/cli/config/examples/product-compliance.cordis.yml). The [user guide](../../../docs/user/guide/product-compliance.md) covers direct composer submission and reports. Existing Agent, attachment, jobs and storage-domain services are required; the optional tool and UI packages use this same service. The receiving Agent needs one tool-jobs controller; shipped Web presets already provide it. Avoid mounting a second controller on the Host, which duplicates completion notices.

| Field | Default | Meaning |
|---|---|---|
| `roots` | `[]` | Stable source ids and labels with private Host directory paths; unavailable drives do not block activation. |
| `visionBaseUrl` | `https://api.deepseek.com` | OpenAI-compatible endpoint; `/chat/completions` is appended. |
| `visionModel` | `deepseek-flash` | Model used for image recognition and contextual assessment. |
| `visionApiKeyEnv` | `DEEPSEEK_API_KEY` | Credential reference resolved through the configured credential provider, or environment when none is mounted. |
| `visionDisableThinking` | `false` | Sends `thinking:{type:'disabled'}` so a reasoning model cannot spend the whole answer budget thinking. |
| `productConcurrency` | `2` | Products inspected concurrently within one report; integer from 1 to 16. |
| `imageConcurrency` | `4` | Shared image recognition concurrency limit within one report; integer from 1 to 16. |
| `browserCdpUrl` | omitted | DevTools URL of the one logged-in Chrome shared by every tenant; preferred over a private profile. |
| `browserTunnelUrl` | omitted | IPv4-loopback CONNECT proxy used by shared Chrome, for example `http://127.0.0.1:9334`; required with `browserCdpUrl`. |
| `browserTunnelListenPort` | omitted | Start the shared listener in exactly one long-running Host; zero allocates a port and logs its URL. Other tenant Hosts only reference `browserTunnelUrl`. |
| `browserProfileDir` | omitted | Absolute, tenant-private directory reserved for the fallback inspection browser. |
| `browserAllowFakeIp` | `false` | Accept a TUN proxy's fake-ip DNS answers (`198.18.0.0/15`) for hosts the shared tunnel admits. |
| `browserDnsServers` | `[]` | DNS server IPs for the listener owned by this Host or its private browser. Configured servers resolve IPv4 A records for each CONNECT connection; an empty list uses OS DNS. Every answer must satisfy the public-address policy, and the TCP connection uses a checked numeric address. A tenant referencing a shared tunnel uses that listener’s DNS policy. |
| `limits` | Loader defaults | Bounded files, products, bytes, text, pixels and overlapping image tiles. |

See the generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-product-compliance) for all fields. Submit a `links` source for links or a `materials` source for uploaded files and copy. Without explicit groups, `grouping: 'single'` keeps the selection in one product. Optional `groups` assigns each original upload path to exactly one named product before ZIP expansion; each group may own copy, and repeated names remain independent products. Explicit groups require `grouping: 'single'` and omit top-level `name` and `text`. All groups share the configured product, file, byte and text limits. The direct UI treats URLs beside attachments as copy and leaves configured drive roots to other Host clients and tools.

Chrome sends HTTPS requests and owns TLS negotiation, cookies and redirects. A loopback CONNECT tunnel restricts destination domains, rejects private DNS answers, and connects to a checked address without decrypting TLS. CDP reads decoded response streams under the configured per-file and total byte limits; oversized or interrupted resources remain unchecked. Image downloads use the same Chrome context. Private browsers own an automatically configured ephemeral tunnel. Shared Chrome requires `browserTunnelUrl`, a matching `--proxy-server` startup option, and one shared listener. Shared Chrome must use one fixed proxy for all protocols, without PAC rules, protocol-specific direct routes or bypass exceptions. Before opening any product or login URL, each owned page must obtain the listener’s identity through Chrome and complete a local HTTPS CONNECT probe; missing HTTP or HTTPS proxying fails closed. See the [shared-browser migration](../../../docs/upgrade-guide/v0.2.1-rc.2/native-taobao-browser/guide.md) for startup and environment settings. The tunnel Host must stay running while tenants use Chrome; stop tenant collection before stopping it. No certificate installation is required, and native networking does not guarantee that Taobao will stop requesting account verification.

The Host canonicalizes every `links` item before it creates a report or starts a browser context. Taobao and Tmall product URLs, and recognized `m.tb.cn`, `e.tb.cn`, and `s.click.taobao.com` share links, keep that policy. A `mms.pinduoduo.com` URL that carries `goods_id` or `id` is rewritten to `https://mms.pinduoduo.com/goods/goods_detail?goods_id=…` and is never opened on an edit-product path. One invalid URL rejects the complete request with `product-compliance/invalid-link`; no failure report is created.

A Pinduoduo inspection reads only the phone preview iframe on goods_detail (`decoration_preview` or `yangkeduo`). It scrolls slowly and stops when the heading 产品参数 is visible. Images above that heading are saved for the existing vision model. The parameter card, content below the heading, and the left merchant form are not inspection inputs. The path does not submit, edit, or publish the product. A preview iframe that shows a login page is recovered by clicking 刷新 beside 预览. A merchant login page with no preview fails that product and does not open the Taobao login window. The shared CONNECT tunnel also admits `pinduoduo.com`, `yangkeduo.com`, and `pddpic.com`. Taobao page routing still admits only Taobao and Tmall destinations.

Every Remote operation is Agent-scoped. Upload receipts and Session attachments are resolved only under that receiving Agent; report and evidence reads additionally require the report's original Session. A direct request supplies `userText` to retain its original text and resolved attachments as a user message after job admission, before the visible report card; omitting it creates no additional user message. This records input without starting a conversation-model turn. Unnamed Session images receive a safe display filename while retaining their attachment identity. Material paths stay relative; duplicate or unsafe paths and configured file, byte, product, text, and pixel limits are rejected before inspection.

Unclassified uploads are inspected as submitted material; absent title, main-image, SKU, or detail labels alone do not create unchecked sections. Unreadable classified sections, failed recognition, and ungrounded findings remain unchecked. Product inspection and image recognition use the limits above; Taobao collection and report writes stay serial, and pause or cancellation waits for started work to settle. Historical reports retain their saved results; a new submission uses the current judgment.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Uploads, safe ZIP expansion and read-only source snapshots share one material parser. Raw files and model image tiles are immutable attachments. Link validation finishes before report persistence and browser acquisition. Reports and successful image recognitions live in the `product_compliance` storage domain. Exact model inputs are flushed to the Session before transmission, and original responses are retained separately, including any configured thinking option. Report and history reads reconcile interrupted work into the Session card without invoking a model. Continuation can select one eligible product, reuse successful recognition and recompute its assessment from all current product evidence; failed retries retain previous findings. Unsupported files, missing originals, incomplete source sections and uncertain region attribution require replacement material or human review. Cancellation during admission prevents the job from starting.

Report publications retain batch counts and per-product names, lifecycle states, issue, confirmation and unchecked counts, retry eligibility and available failure reasons. Empty internal-record placeholders do not count as confirmations. Earlier publications may omit per-product summaries or unchecked counts; absence does not establish complete inspection. Inspection jobs retain ownership, progress and cancellation but suppress model completion notices, including after continuation. Completion updates the report and card without injecting a message or waking the conversation model; a user-requested follow-up reads the retained report.

The shared Chrome keeps login state for every tenant; without `browserCdpUrl`, a tenant-private persistent profile is used instead. Capture excludes account, contact and shop-promotion fields. Only one report or the sign-in window navigates and accepts input at a time. A batch that pauses for Taobao verification releases the browser: `productCompliance/account` reports whether the shared account is signed in, and the login window opened outside a report lets the operator scan in; the batch then resumes. Manual login uses transient binary frames and enumerated input operations; passwords, verification codes, cookies and login screenshots are excluded from inspection events, attachments and reports. Source navigation and browser downloads reject private-network destinations.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Media subsystem](../../../docs/subsystems/media.md) — owning package family.
- [Inspection tools](../tool-product-compliance/README.md) — submission and follow-up queries.
- [Inspection UI](../ui-product-compliance/README.md) — intake, evidence and login controls.
- [Background jobs](../../jobs/jobs/README.md) — progress, cancellation and ownership.
- [Shared Taobao browser](../../../.agents/notes/implemented/architecture/2026-10-23-product-compliance-shared-taobao-browser.md) — why every tenant uses one logged-in Chrome.
- [Pinduoduo preview](../../../.agents/notes/implemented/feature/2026-10-27-pinduoduo-preview-compliance.md) — why a merchant goods_detail link is read from the phone preview and stops at 产品参数.

<a id="model-experience"></a>
## Model Experience

### External inspection requests

#### What the model sees

The recognition model receives selected image tiles and classifies each observation as product, shop, platform or uncertain. Assessment admits only product observations and selected product text; uncertain attribution remains unchecked. The scope covers titles, main images, SKU, details and product-authored promotion. Parameter conflicts require grounded statements about the same variant and parameter; sales and stock are different measurements. Missing authorization or business records remain pending verification. Text citations retain original line breaks, and parameter comparisons retain both sources. The endpoint must support JSON-object response mode. `productCompliance/model-input` and `productCompliance/model-output` retain requests and answers, including optional thinking settings, without ordinary chat messages. Login inputs never enter these requests. Direct submission does not invoke the conversation model; user-requested follow-ups use the [inspection tools](../../../docs/tool-catalog.md#deepseek-aidsh-tool-product-compliance). Model classifications and inferences still require human review.

#### Token effect

Image recognition and per-product assessment incur separate model calls. Repeated images in one batch reuse recognition; product-specific assessment remains separate.

#### KV Cache effect

Rule instructions stay stable within one recorded rule version. Product text, recognition results and image tiles vary between requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Images, TXT, Markdown, CSV, TSV, XLSX, and ZIP are inspected. Word, PDF, legacy XLS and unsupported spreadsheet content are not inspected; their absence is reported explicitly.
- Real Taobao login, company-network access, mapped-drive permissions, and large-folder intake require acceptance on the target service machine. A restricted or incomplete listing never receives a complete-coverage result.
- Live Pinduoduo merchant login, preview scrolling, and image hosts outside `pinduoduo.com`, `yangkeduo.com`, and `pddpic.com` need acceptance on the target service machine. Unit tests use a fake preview and do not open Pinduoduo.
- The initial engine uses direct vision rather than the service machine's OCR. Logo standards and internal approval or authorization records must be supplied separately for definitive verification.
- Browser profiles are tenant-private deployment data. Do not point multiple tenant Hosts at one profile or place profiles inside release directories.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Local fixture tests exercise real Loader composition and Chromium with synthetic platform responses; they do not establish real Taobao availability. Pinduoduo tests use a fake phone preview and do not open the merchant site.

</details>
