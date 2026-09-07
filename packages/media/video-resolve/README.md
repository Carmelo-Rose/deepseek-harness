---
description: "Service Definition for the video-resolution capability seam (ctx.videoResolve): platform providers that turn a share-page URL into downloadable video bytes, for maintainers composing video input."
kind: "package-reference"
---

# @deepseek-ai/dsh-video-resolve

English | [中文](README.zh.md)

Service Definition for `ctx.videoResolve`: a registry of platform providers that turn a share-page URL — a Douyin link, and later others — into downloadable video bytes.

## Summary

A share page is not a video file. Handing `https://v.douyin.com/xxx` to an inference vendor yields HTML, which a model will then describe as though it were the video, so the failure is silent and the output is fabricated. `dsh-video-resolve` is the seam that closes that gap: providers register platform knowledge, and consumers ask for bytes. Selection is by URL rather than by config — a provider claims a URL through `canResolve`, so registering several platforms side by side never becomes a question of ordering or of which id was configured. The service owns no platform knowledge and performs no I/O of its own. Mount it with at least one provider, such as [`dsh-video-resolve-douyin`](../video-resolve-douyin/README.md); its only consumer today is [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.md). No runtime invariant companion is published; the registry holds provider registrations with no independent event sequence or durable data relation.

## Table of Contents

- [Service](#service)
- [Bytes, not URLs](#bytes-not-urls)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="service"></a>
## Service

| Member | Signature | Behavior |
|---|---|---|
| `registerProvider` | `(provider) => () => void` | Registers one platform resolver and returns its disposer. A duplicate id throws, so a misconfigured composition fails at load instead of resolving through whichever registration happened to win. |
| `canResolve` | `(url: string) => boolean` | Whether any registered provider claims `url`. A provider that throws from its own `canResolve` is skipped rather than taking the seam down. |
| `resolve` | `(request) => Promise<ResolvedVideo>` | Dispatches to the first provider claiming `request.url`. Throws `VideoResolveError('NO_PROVIDER')` when none does. |

A `VideoResolveRequest` carries the `url`, an inclusive `maxBytes` cap, and an optional `signal`. `VideoResolveError` classifies failures as `NO_PROVIDER`, `UNSUPPORTED_URL`, `SOURCE_NOT_FOUND`, `DOWNLOAD_FAILED`, or `VIDEO_TOO_LARGE`.

-----

<a id="bytes-not-urls"></a>
## Bytes, not URLs

`ResolvedVideo` returns `data: Uint8Array`, not a link. That is the deliberate shape: platform CDN URLs are typically usable only with the platform's own `Referer` and expire quickly, so a resolved link handed to an inference vendor produces a fetch failure rather than a video. The provider is the only party that can send the right headers, so it downloads. A provider that genuinely yields a publicly fetchable link still reports it in `sourceVideoUrl`, for diagnostics only.

The `maxBytes` cap belongs to the request rather than to provider config because the consumer knows its own ceiling — for `video_to_prompt` that is the base64 request-body limit — and a provider must fail with `VIDEO_TOO_LARGE` rather than return a truncated file.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through whichever consumer resolves a video; this package registers no prompt, schema, or result text of its own.

#### KV Cache effect

None. The seam performs no request assembly.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **One provider per URL**: the first registration claiming a URL wins, and there is no fallback to a second provider when it fails. A platform with several viable resolution strategies must express that inside its own provider.
- **No caching**: every `resolve` re-reads the page and re-downloads. Repeated analysis of one link pays the full cost each time.
- **Byte-returning only**: there is no streaming variant, so a resolved video is fully buffered. The `maxBytes` cap is what keeps that bounded.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Keep platform knowledge out of this package: it holds providers and dispatches, nothing else. If a second consumer appears with a different need (a URL rather than bytes, or streaming), extend the result type rather than letting either consumer's shape dictate the contract.

</details>
