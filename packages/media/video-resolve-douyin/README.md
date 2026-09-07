---
description: "Douyin provider for the video-resolution seam: drives a real browser to the share page, ranks the video sources it exposes, and downloads the watermark-free one, for maintainers composing Douyin video input."
kind: "package-reference"
---

# @deepseek-ai/dsh-video-resolve-douyin

English | [中文](README.zh.md)

The Douyin `VideoResolveProvider`: drives a real browser to the share page, ranks the video sources the page exposes, and downloads the best one as bytes. It contributes to [`ctx.videoResolve`](../video-resolve/README.md) without owning the service.

## Summary

`dsh-video-resolve-douyin` turns `https://v.douyin.com/xxx` into video bytes so a consumer such as [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.md) can analyze it. It opens the share URL in a real browser and reads the payloads the page fetches for itself, then ranks the video sources those payloads expose and downloads the highest-ranked one that answers with real video bytes. The browser is not a convenience: Douyin serves an unsigned HTTP client no video source at all, and the signature its detail endpoint demands is computed by the page's own JavaScript — so the page has to make that request. **No request signing is performed and none is reimplemented.** The provider needs no credential; it needs an installed browser channel and a timeout. The older page-read path is kept as the no-browser fallback. Ported from the Mono extension, whose shipping Douyin module works the same way.

## Table of Contents

- [Provider](#provider)
- [How a page is read](#how-a-page-is-read)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="provider"></a>
## Provider

| Member | Behavior |
|---|---|
| `id` | `douyin` |
| `canResolve` | True for any host equal to or under `douyin.com` or `iesdouyin.com`. |
| `resolve` | Drives a browser to the share URL, ranks the sources the page exposes, downloads the best, and returns bytes plus `sourceId` (the aweme id), `title`, `author`, and `sourceVideoUrl`. |

Failures are `VideoResolveError`s: `UNSUPPORTED_URL` for a non-Douyin link, `SOURCE_NOT_FOUND` when the page exposed no downloadable video (a private, deleted, or image-only post, or a verification interstitial), `VIDEO_TOO_LARGE` above the request's cap, and `DOWNLOAD_FAILED` when every candidate refused. A caller abort is rethrown unchanged rather than reported as a platform failure.

A browser failure that is not itself an answer — the channel is not installed, the launch failed — falls through to the page-read path, and the browser's own message is appended to that path's failure so one error line says which of the two the deployment should fix. A `SOURCE_NOT_FOUND` or `VIDEO_TOO_LARGE` from the browser is the answer, so it is not retried through a path that would reach the same conclusion more slowly.

-----

<a id="how-a-page-is-read"></a>
## How a page is read

### The browser path (primary)

1. **Load the share URL in a real Chromium** through `playwright-core`, driving an installed browser channel (`chrome` by default) rather than a downloaded one.
2. **Watch what the page fetches for itself.** Every JSON, JavaScript, or HTML response body is kept. The page's own scripts compute the `X-Bogus` / `a_bogus` / `_signature` values the web detail endpoint demands, so letting the page issue that request is the only way to obtain a signed one. **Nothing is signed here and no signing algorithm is reimplemented** — the same principle as Mono's shipping Douyin module.
3. **Settle, then read.** The signed detail fetch happens after `domcontentloaded`, so the resolver keeps watching for `browserSettleMs` instead of reading markup. Any `<video>`/`<source>` address the player committed to the DOM is collected too.
4. **Hand everything to the same parser** used below, so the candidate scoring stays one asset rather than two.
5. **Download through the browser context.** `context.request.get` carries the context's cookies and the settled page URL as `Referer`, which a bare fetch cannot reproduce.

### The page-read path (fallback)

Kept for a deployment with no browser installed, and for the day Douyin serves data to a plain client again. It follows the short link, merges the web detail endpoint, the `iesdouyin.com` mobile share page and the original HTML, and extracts embedded JSON in the three shapes Douyin used to ship: the percent-encoded `RENDER_DATA` script, the plain `__UNIVERSAL_DATA_FOR_REHYDRATION__` script, and bare `window._ROUTER_DATA` / `__INIT_PROPS__` / `__INITIAL_STATE__` assignments (read with a brace-balancing scanner that ignores braces inside strings). **As of 2026-09-07 this path resolves nothing**: `www.douyin.com/video/<id>` answers with a JS-VM bootstrap shell carrying none of those three shapes, `_ROUTER_DATA` on the mobile share page no longer carries `videoInfoRes`, and the detail endpoint answers an unsigned request with `403 Blocked by ArgusSecurityPlugin Uifid Not Found`.

### Shared by both paths

- **Collect and rank candidates.** Every payload is walked for video URLs, remembering the JSON path each came from. Scores put `play_addr` (+90) and `/aweme/v1/play` (+80) on top, and push `playwm` / `watermark` (−60) and `.m3u8` (−90) to the bottom — **that ranking is what makes the chosen source the watermark-free one**. The host allowlist is what keeps a site asset off `douyinstatic.com` from being mistaken for the video.
- **Download with sniffing.** Each candidate is tried in order and accepted only when the body is really a video: ISO-BMFF (`ftyp`) or Matroska/WebM (EBML) magic bytes, and never a body that starts as HTML or JSON. A block page served under `Content-Type: video/mp4` is rejected rather than passed on as a corrupt file.

The ranking weights are the migrated asset — they are what was validated against live pages. Change them only against real pages.

-----

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `timeoutMs` | `30000` | Per-request timeout for navigation, each page read, and each download attempt. |
| `browser` | `true` | Drive a real browser before falling back to the plain page read. Turning it off makes every share link fail today; do it only where no browser is installed and that failure is the wanted answer. |
| `browserChannel` | `chrome` | Installed browser channel to drive, e.g. `chrome` or `msedge`. |
| `browserExecutablePath` | *(unset)* | Explicit browser binary, when the channel is not installed under its standard name. |
| `browserHeadless` | `true` | Run the browser without a visible window. |
| `browserSettleMs` | `9000` | How long to keep watching the page after it loads, for the signed request it issues itself. |

```yaml
- id: video-resolve
  name: '@deepseek-ai/dsh-video-resolve'

- id: video-resolve-douyin
  name: '@deepseek-ai/dsh-video-resolve-douyin'
```

No credential is required. A browser **is**: the deployment needs Chrome or Edge installed for `browserChannel` to resolve, and `playwright-core` present to drive it.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through whichever consumer resolves a video; this package registers no prompt, schema, or result text of its own.

#### KV Cache effect

None. The provider performs no request assembly.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Douyin only**: Xiaohongshu and Bilibili share pages are not handled. Each needs its own provider; the seam is shaped for that, and this package must not grow a second platform.
- **A browser must be installed**: the primary path drives Chrome or Edge through `playwright-core`. Without one, resolution falls back to the page read, which Douyin currently answers with nothing.
- **The page-read fallback resolves nothing today**: it is kept for a browser-less deployment and for a future in which Douyin serves data to a plain client again, not because it works now. `tests/parse.spec.ts` pins the shapes it knows, so those fixtures test the parser, never the live platform.
- **A visit costs seconds, not milliseconds**: a real page load plus `browserSettleMs` puts one resolution in the ten-second range, and each one launches and closes its own browser so no platform state accumulates across this deployment's users.
- **Browser `User-Agent`**: the requests present desktop and mobile browser agents. This is a deliberate exception to the repo's "never a browser disguise" default (see `dsh-web-fetch-http`), scoped to this provider: Douyin serves a data-bearing document only to a browser-shaped client, so a product agent receives a shell with no video source. The exception does not travel to the general HTTP fetch tool.
- **Image-only posts are not handled**: a Douyin image post resolves to `SOURCE_NOT_FOUND` rather than returning its images. The seam's contract is video bytes.
- **No caching or retry budget**: every resolution re-reads the page and re-downloads; a transient CDN failure surfaces to the caller.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`src/parse.ts` is pure and dependency-free so the whole page-shape contract is testable from fixture HTML with no network; `src/provider.ts` owns every fetch and `src/browser.ts` owns the browser. Keep that split — it is what makes a page-shape change diagnosable, and it is why `src/browser.ts` takes an injected `BrowserLauncher` so `tests/browser.spec.ts` exercises the whole flow without one.

Ported from the Mono deployment's veFaaS `video/resolve` function, then corrected against the live platform: that server-side scraper is the half Douyin's risk control defeats, while Mono's *shipping* Douyin module (`douyin/README.md`) resolves through a real browser tab whose in-page fetches carry valid signatures. The browser path here is that mechanism without the extension. Mono's version also ends by uploading to object storage and returning a presigned URL, because its consumer passed a URL to the vendor. This port still stops at bytes: `video_to_prompt` inlines them as base64, so no object storage is involved yet.

</details>
