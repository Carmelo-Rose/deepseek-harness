---
description: "Inspect product copy, images and Taobao listings against the MINISO content checklist, retaining evidence and explicit unchecked content."
kind: "package-reference"
---

# @deepseek-ai/dsh-product-compliance

English | [中文](README.zh.md)

## Summary

Check batches of product materials or Taobao/Tmall listings and retain a report with the original evidence. MINISO and 名创优品 are allowed house-brand names; a product's own series name, style heading, or fabric English is not another brand. A text line already located in a person photo's lower-right corner counts as its AI label. Other content rules still apply. Report concrete content problems and retain authorization tasks for identified third-party subjects. Compare product codes, composition, dimensions and operations approval with the reference workbook. Unsubstantiated allegations do not request proof or human review. Inspection never changes the source material or listing.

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
| `logoReferences` | `[]` | Approved Logo images, each with a unique `id` and absolute `path`; an empty list disables local reference matching. |
| `logoComparison` | Loader defaults | Bounded localization, pixel differences, local difference windows and alignment tolerance. |
| `logoSizeToleranceRatio` | `0.05` | Relative width or height differences within this ratio do not establish inconsistent sizing. |
| `logoPlacements` | `[]` | Required main-image Logo rectangles, each with the image `width`, `height` and `box`; another image size with the same aspect ratio uses the rectangle scaled. An empty list leaves Logo position and size to the model. |
| `logoPlacementTolerancePixels` | `4` | Allowed edge offset from a placement rectangle, in that placement's pixels and scaled with the image. |
| `logoClaimPaddingPixels` | `8` | Native-pixel margin used to separate nearby text from a verified Logo; verification stays associated with its source observation. |
| `masterWorkbookPath` | unset | Absolute path to the read-only product reference workbook. |
| `masterSheetName` | `2026秋冬款` | Worksheet containing the product reference. |
| `masterSizeDefaultUnit` | `cm` | Unit for reference-workbook dimensions without a unit: `mm`, `cm`, or `m`. Explicit units take precedence; product evidence does not inherit this unit. |
| `masterWorkbookLimits` | Loader defaults | Bounds for the ZIP directory, selected XML entries, rows, cell text and shared strings. |
| `visionBaseUrl` | `https://api.deepseek.com` | OpenAI-compatible endpoint; `/chat/completions` is appended. |
| `visionModel` | `deepseek-flash` | Model used for image recognition and contextual assessment. |
| `visionApiKeyEnv` | `DEEPSEEK_API_KEY` | Credential reference resolved through the configured credential provider, or environment when none is mounted. |
| `visionDisableThinking` | `false` | Sends `thinking:{type:'disabled'}` so a reasoning model cannot spend the whole answer budget thinking. |
| `visionTemperature` | `0` | Sampling temperature for every recognition, review and assessment request, from 0 to 2; `0` minimizes variation between repeated inspections of the same material. |
| `visionRetries` | `1` | Additional attempts for one model call after a timeout, network failure, 429 or 5xx answer; integer from 0 to 5. Each attempt has the full `visionTimeoutMs` and is recorded as its own `productCompliance/model-input`. |
| `productConcurrency` | `2` | Products inspected concurrently within one report; integer from 1 to 16. |
| `imageConcurrency` | `4` | Shared image recognition concurrency limit within one report; integer from 1 to 16. |
| `browserCdpUrl` | omitted | DevTools URL of the one logged-in Chrome shared by every tenant; preferred over a private profile. |
| `browserTunnelUrl` | omitted | IPv4-loopback CONNECT proxy used by shared Chrome, for example `http://127.0.0.1:9334`; required with `browserCdpUrl`. |
| `browserTunnelListenPort` | omitted | Start the shared listener in exactly one long-running Host; zero allocates a port and logs its URL. Other tenant Hosts only reference `browserTunnelUrl`. |
| `browserStartTask` | _(empty)_ | Windows scheduled task that starts the shared Chrome when its DevTools endpoint is down; only used with `browserCdpUrl`. Empty disables auto-start. |
| `browserStartTimeoutMs` | `30000` | Wait for the shared Chrome DevTools endpoint after starting its task, in milliseconds. |
| `browserProfileDir` | omitted | Absolute, tenant-private directory reserved for the fallback inspection browser. |
| `browserAllowFakeIp` | `false` | Accept a TUN proxy's fake-ip DNS answers (`198.18.0.0/15`) for hosts the shared tunnel admits. |
| `browserDnsServers` | `[]` | DNS server IPs for the listener owned by this Host or its private browser. Configured servers resolve IPv4 A records for each CONNECT connection; an empty list uses OS DNS. Every answer must satisfy the public-address policy, and the TCP connection uses a checked numeric address. A tenant referencing a shared tunnel uses that listener’s DNS policy. |
| `limits` | Loader defaults | Bounded files, products, bytes, text, pixels and overlapping image tiles. |
| `wecomAgentId` | `1000009` | AgentId of the self-built WeCom app. Recipients see the Agent app chat. |
| `wecomCorpIdEnv` | `PRODUCT_COMPLIANCE_WECOM_CORP_ID` | Name of the environment variable that holds the corp id. The value is read on the server at send time and is not stored in configuration. |
| `wecomSecretEnv` | `PRODUCT_COMPLIANCE_WECOM_SECRET` | Name of the environment variable that holds the app secret. The value is read on the server at send time and is not stored in configuration. |
| `wecomRecipients` | `[]` | Members who may receive a report. `label` is the display name. `userId` is the address-book UserID and may be empty. The phase-1 label 何盈快 is added when the list does not already contain it; its UserID is `PRODUCT_COMPLIANCE_WECOM_USER_HE_YINGKUAI` and stays empty until operations sets that variable. |
| `shareRecipients` | `[]` | dsh accounts who may open a shared report after signing in. `accountId` is the signed-in account id. |

Forwarding a finished report sends an overview image, a short count, and the Excel file through the WeCom self-built app, or grants a configured dsh account permission to open the same overview and then the evidence. Excel stays a download. A UserID outside the app's visible department fails with WeCom's `invaliduser` or errcode 81013. Sending the same report to the same UserID again waits for confirmation. The corp id and app secret stay in the server environment named above.

See the generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-product-compliance) for all fields. Submit a `links` source for links or a `materials` source for uploaded files and copy. A `report` source accepts an owned `reportId` and creates a separate inspection, rereading saved original materials with their paths, sections and product grouping; linked products are collected again. The earlier report remains unchanged. Finish or cancel a running or login-paused report before checking it again. Without explicit groups, `grouping: 'single'` keeps the selection in one product. Optional `groups` assigns each original upload path to exactly one named product before ZIP expansion; each group may own copy, and repeated names remain independent products. Explicit groups require `grouping: 'single'` and omit top-level `name` and `text`. All groups share the configured product, file, byte and text limits. The direct UI treats URLs beside attachments as copy and leaves configured drive roots to other Host clients and tools.

Logo standards are read-only deployment files outside the release tree. Use a tightly cropped transparent PNG in which only the mark is opaque: one connected mark, such as a shopping bag with internal lettering, or the separate letters of one wordmark, such as `MINISO`. The service validates and snapshots each standard at activation; unreadable files stop activation. Set `PRODUCT_COMPLIANCE_LOGO_REFERENCE` for the supplied Web overlay. Local pixel matching compares the mark's shapes and provides an acceptance shortcut. It also measures the matched Logo's dominant color; a distance from the standard's color above `logoComparison.maxForegroundColorDistance` is reported as a Logo change. On a main image whose size, or aspect ratio, has a `logoPlacements` entry, the position and size of the top-left matched Logo are compared with that rectangle. Visual screening reports only clearly wrong versions, genuinely altered brand lettering or severe overall distortion; ordinary letter spacing, fine strokes, compression and proportional scaling are accepted. An inconclusive visual judgment or unlocalized pixel region does not create a manual-review or retry finding and does not certify that Logo. Image-read and model-call failures remain unchecked and eligible for retry. Verification retains its source observation and covers contained brand observations regardless of their order. A verified Logo is the house mark, so its OCR reading cannot establish another brand, a third-party IP, an authorization task, a typo or a Logo defect. A third-party IP placement result needs a named IP other than the house mark and its OCR readings. Nearby text and independent graphics remain inspected; position and size checks retain original-image measurements. Visual screening includes the original image so crop omissions do not become defects.

Chrome sends HTTPS requests and owns TLS negotiation, cookies and redirects. A loopback CONNECT tunnel restricts destination domains, rejects private DNS answers, and connects to a checked address without decrypting TLS. CDP reads decoded response streams under the configured per-file and total byte limits; oversized or interrupted resources remain unchecked. Image downloads use the same Chrome context. Private browsers own an automatically configured ephemeral tunnel. Shared Chrome requires `browserTunnelUrl`, a matching `--proxy-server` startup option, and one shared listener. Shared Chrome must use one fixed proxy for all protocols, without PAC rules, protocol-specific direct routes or bypass exceptions. Before opening any product or login URL, each owned page must obtain the listener’s identity through Chrome and complete a local HTTPS CONNECT probe; missing HTTP or HTTPS proxying fails closed. See the [shared-browser migration](../../../docs/upgrade-guide/v0.2.1-rc.2/native-taobao-browser/guide.md) for startup and environment settings. The tunnel Host must stay running while tenants use Chrome; stop tenant collection before stopping it. No certificate installation is required, and native networking does not guarantee that Taobao will stop requesting account verification.

The Host canonicalizes every `links` item before it creates a report or starts a browser context. Taobao and Tmall product URLs, and recognized `m.tb.cn`, `e.tb.cn`, and `s.click.taobao.com` share links, keep that policy. A `mms.pinduoduo.com` URL that carries `goods_id` or `id` is rewritten to `https://mms.pinduoduo.com/goods/goods_detail?goods_id=…` and is never opened on an edit-product path. One invalid URL rejects the complete request with `product-compliance/invalid-link`; no failure report is created.

A Pinduoduo inspection reads the decoration preview on goods_detail and the matching buyer preview. It collects the product title, carousel main images, SKU images with their names, and the complete detail image sequence including product parameters. Detail coverage remains partial when the sequence cannot be verified against the buyer preview or an image cannot be read. Pure brand-introduction detail images are skipped and listed in the report; mixed images and uncertain classifications receive product-content inspection without a classification-review finding. `pddPreviewTimeoutMs` sets the preview-capture deadline independently of each vision call; browser startup and cleanup can finish later. While cancelled initialization settles, later reports and login requests receive `browser-busy`; an administrator must inspect an owned tab that cannot close. The merchant form is not an inspection input, and this path does not submit, edit, or publish the product. A preview login can be refreshed beside 预览; a merchant login page without a preview fails that product. The shared CONNECT tunnel admits `pinduoduo.com`, `yangkeduo.com`, and `pddpic.com`; Taobao page routing admits only Taobao and Tmall destinations.

Every Remote operation is Agent-scoped. Upload receipts and Session attachments are resolved only under that receiving Agent; report and evidence reads additionally require the report's original Session. A direct request supplies `userText` to retain its original text and resolved attachments as a user message after job admission, before the visible report card; omitting it creates no additional user message. Optional `folderOrigins` records original folder names and uploaded paths separately from product assignments. Its paths must belong to the submitted materials exactly once. The admitted message retains each folder's original byte total and final content-position, attachment-id and relative-path mapping in its source; repeated identical images remain distinct occurrences. Legacy sources retain their usual attachment presentation. With the optional session-title service, a first-message inspection uses `检测 ·` and the first confirmed product's eight-digit code beginning with `62`, or its name when no code matches; multiple products include the count. For links, the temporary `商品` title updates after the first product name is collected, including after login and retry. User-renamed and existing conversations keep their titles. This records input without starting a conversation-model turn. Unnamed Session images receive a safe display filename while retaining their attachment identity. Material paths stay relative; duplicate or unsafe paths and configured file, byte, product, text, and pixel limits are rejected before inspection.

Files named `Thumbs.db` are ignored in uploads and ZIP archives. Folders, loose files, ZIP contents and drive snapshots are inspected within the submitted material; absent title, main-image, SKU or detail sections do not create missing-section findings. Folder and group names are display names, not title evidence. An explicit section assignment takes precedence over path classification. SKU directories and SKU-marked filenames directly inside a main-image directory are classified before their main-image parent; `主图/750` and `主图/800` remain main images, and `images` contains detail images. Links still require complete collection of all four sections.

Unreadable submitted sections, failed recognition, and images with no readable content remain unchecked. Readable unclassified content whose attribution is uncertain requires human review. Unsupported authorization, spelling and advertising allegations are discarded. Japanese findings use independent body-text observations; Logo graphics and OCR readings inside their regions are excluded. Kana read from an image become a finding only after a review of the original image and the cited region confirms them, because recognition can transcribe Chinese such as `图片由AI生成` as Japanese; a rejected or inconclusive review creates no finding, and a failed review remains unchecked and eligible for retry. Each vulgar-promotion candidate receives an independent review of the complete source and original image; only a specific, evidenced sexual suggestion, explicit sexual content or vulgar abuse becomes an issue. Ordinary design and styling copy, and inconclusive reviews, create no vulgarity or manual-review finding. Original-image, model-call and response-decoding failures remain visible and eligible for retry; raw model responses stay in the audit log. Malformed recognition JSON is reported as a response-format failure with a retry action; it does not establish poor image quality or incorrect model configuration. Unchecked rule reviews retain their business rule; unchecked `source-coverage` denotes a material or whole-assessment failure. A wrong material reference is corrected only when its unique file location, complete quotation and recorded region identify the source. A completed street-scene review with no other brand, including one containing only the house brand, does not require manual brand verification. Product inspection and image recognition use the limits above; Taobao collection and report writes stay serial, and pause or cancellation waits for active detection work; cancelled browser initialization can continue in isolation until it settles. Historical reports retain their saved results; a new submission uses the current judgment.

Product-code matching ignores the `MINISO-` prefix on product and workbook values. An unmatched code leaves material, size and operations approval unverified until a workbook product is selected; it does not establish a parameter difference. Workbook comparison also reads explicitly labelled parameters from `product/other` observations, parsed independently without borrowing neighbouring values. It joins adjacent percentage lines of one material recipe while preserving the full quotation; distinct product parts and ambiguous values remain separate. Label names of one fibre compare as that fibre: `羊毛` and `绵羊毛`, `粘胶纤维` and `粘纤`, `莱赛尔` and `莱赛尔纤维`, and `莫代尔` and `莫代尔纤维`. Dimensions compare numeric values after unit conversion for every product category; “含须” and “不含须” annotations in labels or values do not affect the result. Original values remain in the evidence. `masterSizeDefaultUnit` resolves only a unitless workbook dimension, so `55-60` with `cm` matches product evidence `55cm-60cm`. New reference records retain `sizeDefaultUnit` beside the original cell value; an absent field in an older report remains unknown. The reference version includes the sheet, rows and default unit, and a changed reference requires a new inspection.

<a id="understand-the-implementation"></a>
## Understand the implementation

Reports describe what needs changing, what needs confirmation and what could not be assessed separately from whether inspection finished. Excel retains the source evidence and existing columns; its unchecked count is the number of exported unchecked records, not a sum of image and section counts. Known historical wording uses short descriptions on display and export without changing the saved report. Retired checks stay excluded from report summaries, exports and follow-up answers.

<details>
<summary>Implementation internals — click to expand</summary>

Uploads, safe ZIP expansion and read-only source snapshots share one material parser. Raw files and model image tiles are immutable attachments. Link validation finishes before report persistence and browser acquisition. Reports and successful image recognitions live in the `product_compliance` storage domain. Exact model inputs are flushed to the Session before transmission, and original responses are retained separately, including any configured thinking option. Report and history reads reconcile interrupted work into the Session card without invoking a model. Continuation can select one eligible product, reuse successful recognition and recompute its assessment from all current product evidence; failed retries retain previous findings. Unsupported files, missing originals, incomplete source sections and uncertain region attribution require replacement material or human review. Cancellation during admission prevents the job from starting.

Report publications retain batch counts and per-product names, lifecycle states, issue, confirmation and unchecked counts, retry eligibility and available failure reasons. Empty internal-record placeholders do not count as confirmations. Earlier publications may omit per-product summaries or unchecked counts; absence does not establish complete inspection. Inspection jobs retain ownership, progress and cancellation but suppress model completion notices, including after continuation. Completion updates the report and card without injecting a message or waking the conversation model; a user-requested follow-up reads the retained report.

The browser-safe `./presentation` entry classifies known finding templates and shares report-version, inspection-scope and checklist results across outputs. A collection gap prevents a clean judgment; partial image results remain usable only when the unavailable material consists of the unread images. `./presentation-zh` renders Chinese report text for Host consumers. Both leave the input judgment and evidence unchanged; unfamiliar historical wording remains available verbatim.

The shared Chrome keeps login state for every tenant; without `browserCdpUrl`, a tenant-private persistent profile is used instead. When `browserStartTask` is set, an unreachable DevTools endpoint runs `schtasks /Run` for that interactive task and waits `browserStartTimeoutMs` before failing closed; the existing login profile is retained. Capture excludes account, contact and shop-promotion fields. Only one report or the sign-in window navigates and accepts input at a time. A batch that pauses for Taobao verification releases the browser: `productCompliance/account` reports whether the shared account is signed in, and the login window opened outside a report lets the operator scan in; the batch then resumes. Manual login uses transient binary frames and enumerated input operations; passwords, verification codes, cookies and login screenshots are excluded from inspection events, attachments and reports. Source navigation and browser downloads reject private-network destinations.

</details>

<a id="further-exploration"></a>
## Further Exploration

- [Media subsystem](../../../docs/subsystems/media.md) — owning package family.
- [Inspection tools](../tool-product-compliance/README.md) — submission and follow-up queries.
- [Inspection UI](../ui-product-compliance/README.md) — intake, evidence and login controls.
- [Background jobs](../../jobs/jobs/README.md) — progress, cancellation and ownership.
- [Shared Taobao browser](../../../.agents/notes/implemented/architecture/2026-10-23-product-compliance-shared-taobao-browser.md) — why every tenant uses one logged-in Chrome.
- [Pinduoduo preview](../../../.agents/notes/implemented/feature/2026-10-27-pinduoduo-preview-compliance.md) — buyer-facing evidence from a merchant goods_detail link.
- [Person-photo watermark](../../../.agents/notes/implemented/feature/2026-10-29-product-compliance-person-photos.md) — why each photo replaces model-proof checks.

<a id="model-experience"></a>
## Model Experience

### External inspection requests

#### What the model sees

The recognition model receives selected image tiles. Classified main, SKU and detail images are product content throughout; only unclassified images use region-by-region product, shop, platform or uncertain attribution. Assessment admits product observations and selected product text. When only uncertain regions contain readable content, assessment also receives those observations and the image requires human review; uncertain fragments beside product content stay excluded. Unsubstantiated allegations do not create review items; actual read or model failures and images with no readable content remain visible and eligible for retry. Assessment receives immutable standard references and actual matched regions while retaining the original image observations. Standard-Logo review also receives the original image to distinguish visible differences from crop omissions. The scope covers submitted titles, main images, SKU, details and product-authored promotion. Workbook comparisons use explicitly labelled product evidence and retain the reference row and values. Spatially aligned, unambiguous image observations join labels, values and recipe continuation lines; a value on the label row takes precedence over text that only starts below the label, such as a following remark; material components with different compositions require review. The smile within the shopping-bag logo is part of that mark; a separate smile still needs review. Each distinct person photo is checked at its own bottom-right corner, including separate photos in a composite; uncertain photo boundaries receive an original-image corner review, and unresolved recognition is reported with its technical reason and retry action. The corner review also receives a local-contrast greyscale copy of the enlarged corner, so a light or translucent label on a similar background counts as present when it is legible in either copy, including a run of two or more consecutive characters of `图片由AI生成` (with `AI` counted as one) when the rest disappears into the background; a background bright enough to erase the label leaves nothing to read. An estimated photo box outside a complete original image receives this review after clipping; a decisive result requires explicit confirmation that the photo and its corner are fully visible. Photos cut by internal tile boundaries remain unresolved. Content judgments follow the user guide's [inspection rules](../../../docs/user/guide/product-compliance.md#inspection-rules). Text citations retain original line breaks, and parameter comparisons retain both sources. The endpoint must support JSON-object response mode. `productCompliance/model-input` and `productCompliance/model-output` retain requests and answers, including optional thinking settings, without ordinary chat messages. Login inputs never enter these requests. Direct submission does not invoke the conversation model; user-requested follow-ups use the [inspection tools](../../../docs/tool-catalog.md#deepseek-aidsh-tool-product-compliance). Human review applies to findings marked for confirmation in the report.

#### Token effect

Approved-pattern matching runs locally. Vulgar-promotion candidates add a separate contextual review, including the original image for image evidence. Each person-photo corner review sends the original image, the enlarged corner and its local-contrast copy. Each distinct kana reading from an image adds one review call with the original image; repeated readings of the same file and region reuse it. Unmatched Logo patterns and source-to-source differences can add image-review calls; identical source regions reuse their review within the product. Image recognition and per-product assessment incur separate model calls. Repeated images in one batch reuse recognition; product-specific assessment remains separate.

#### KV Cache effect

Rule instructions stay stable within one recorded rule version. Product text, recognition results and image tiles vary between requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Images, TXT, Markdown, CSV, TSV, XLSX, and ZIP are inspected. Word, PDF, legacy XLS and unsupported spreadsheet content are not inspected; their absence is reported explicitly.
- Real Taobao login, company-network access, mapped-drive permissions, and large-folder intake require acceptance on the target service machine. A restricted or incomplete listing never receives a complete-coverage result.
- Live Pinduoduo merchant login, the decoration preview, and image hosts outside `pinduoduo.com`, `yangkeduo.com`, and `pddpic.com` need acceptance on the target service machine. Unit tests use a fake preview and do not open Pinduoduo.
- Automatic Japanese checks use visible hiragana, katakana and half-width katakana. Kanji-only Japanese, including `日本製`, requires human inspection.
- The initial engine uses direct vision rather than the service machine's OCR. Suspected spelling errors in images receive a separate cropped-image reading; unclear or conflicting readings require human review. Logo standards and authorization records must be supplied separately for definitive verification.
- Browser profiles are tenant-private deployment data. Do not point multiple tenant Hosts at one profile or place profiles inside release directories.
- WeCom forwarding needs the server environment variables named by `wecomCorpIdEnv` and `wecomSecretEnv`, and 何盈快's address-book UserID in `PRODUCT_COMPLIANCE_WECOM_USER_HE_YINGKUAI`. Unit tests mock `message/send` and do not contact WeCom. A dsh share matches the account signed in on this Host; it is not a public link.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Local fixture tests exercise real Loader composition and Chromium with synthetic platform responses; they do not establish real Taobao availability. Pinduoduo tests use a fake phone preview and do not open the merchant site.

</details>
