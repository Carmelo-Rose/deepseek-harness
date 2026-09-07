---
description: "Douyin provider for the video-resolution seam: reads a public share page, ranks the video sources it embeds, and downloads the watermark-free one, for maintainers composing Douyin video input."
kind: "package-reference"
---

# @deepseek-ai/dsh-video-resolve-douyin

English | [中文](README.zh.md)

The Douyin `VideoResolveProvider`: reads a public share page, ranks the video sources embedded in it, and downloads the best one as bytes. It contributes to [`ctx.videoResolve`](../video-resolve/README.md) without owning the service.

## Summary

`dsh-video-resolve-douyin` turns `https://v.douyin.com/xxx` into video bytes so a consumer such as [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.md) can analyze it. It reads only what Douyin already renders into its public share pages: the short link is followed to its canonical URL, then three sources are merged — the web detail endpoint, the `iesdouyin.com` mobile share page, and the original page HTML — and every embedded JSON payload is walked for video URLs. Candidates are ranked, and the highest-ranked one that answers with real video bytes is returned. **No request signing is performed and none is reimplemented.** The provider needs no credential and no configuration beyond a timeout. Ported from the Mono extension's deployed `video/resolve` function.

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
| `resolve` | Reads the share page, ranks embedded sources, downloads the best, and returns bytes plus `sourceId` (the aweme id), `title`, `author`, and `sourceVideoUrl`. |

Failures are `VideoResolveError`s: `UNSUPPORTED_URL` for a non-Douyin link, `SOURCE_NOT_FOUND` when the page carries no downloadable video (a private, deleted, or image-only post), `VIDEO_TOO_LARGE` above the request's cap, and `DOWNLOAD_FAILED` when every candidate refused. A caller abort is rethrown unchanged rather than reported as a platform failure.

-----

<a id="how-a-page-is-read"></a>
## How a page is read

1. **Follow the short link.** The settled URL supplies both the `aweme_id` and the `Referer` every later request needs.
2. **Merge three sources.** The web detail endpoint (which often refuses an unsigned request — that is expected and survivable), the `iesdouyin.com` mobile share page, and the original HTML. Losing any one of them still leaves the others.
3. **Extract embedded JSON** in the three shapes Douyin ships: the percent-encoded `RENDER_DATA` script, the plain `__UNIVERSAL_DATA_FOR_REHYDRATION__` script, and bare `window._ROUTER_DATA` / `__INIT_PROPS__` / `__INITIAL_STATE__` assignments (read with a brace-balancing scanner that ignores braces inside strings).
4. **Collect and rank candidates.** Every payload is walked for video URLs, remembering the JSON path each came from. Scores put `play_addr` (+90) and `/aweme/v1/play` (+80) on top, and push `playwm` / `watermark` (−60) and `.m3u8` (−90) to the bottom — **that ranking is what makes the chosen source the watermark-free one**.
5. **Download with sniffing.** Each candidate is tried in order and accepted only when the body is really a video: ISO-BMFF (`ftyp`) or Matroska/WebM (EBML) magic bytes, and never a body that starts as HTML or JSON. A block page served under `Content-Type: video/mp4` is rejected rather than passed on as a corrupt file.

The ranking weights and the page shapes are the migrated asset — they are what was validated against live pages. Change them only against real pages.

-----

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `timeoutMs` | `30000` | Per-request timeout for each page read and each download attempt. |

```yaml
- id: video-resolve
  name: '@deepseek-ai/dsh-video-resolve'

- id: video-resolve-douyin
  name: '@deepseek-ai/dsh-video-resolve-douyin'
```

No credential is required.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through whichever consumer resolves a video; this package registers no prompt, schema, or result text of its own.

#### KV Cache effect

None. The provider performs no request assembly.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Douyin only**: Xiaohongshu and Bilibili share pages are not handled. Each needs its own provider; the seam is shaped for that, and this package must not grow a second platform.
- **Page-shape coupling**: resolution reads Douyin's rendered page structure, so a page redesign can break it. The failure is loud (`SOURCE_NOT_FOUND`), never a silently wrong video, and `tests/parse.spec.ts` pins the shapes so a change is visible.
- **Browser `User-Agent`**: the requests present desktop and mobile browser agents. This is a deliberate exception to the repo's "never a browser disguise" default (see `dsh-web-fetch-http`), scoped to this provider: Douyin serves a data-bearing document only to a browser-shaped client, so a product agent receives a shell with no video source. The exception does not travel to the general HTTP fetch tool.
- **Image-only posts are not handled**: a Douyin image post resolves to `SOURCE_NOT_FOUND` rather than returning its images. The seam's contract is video bytes.
- **No caching or retry budget**: every resolution re-reads the page and re-downloads; a transient CDN failure surfaces to the caller.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`src/parse.ts` is pure and dependency-free so the whole page-shape contract is testable from fixture HTML with no network; `src/provider.ts` owns every fetch. Keep that split — it is what makes a page-shape change diagnosable.

Ported from the Mono deployment's veFaaS `video/resolve` function. Mono's version ends by uploading to object storage and returning a presigned URL, because its consumer passed a URL to the vendor. This port stops at bytes: `video_to_prompt` inlines them as base64, so no object storage is involved.

</details>
