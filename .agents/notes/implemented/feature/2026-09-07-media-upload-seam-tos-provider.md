# Agent Note: Media upload seam, TOS provider, and Douyin browser resolution

Status: implemented

English | [中文](2026-09-07-media-upload-seam-tos-provider.zh.md)

## Problem

The [video-to-prompt migration note](2026-09-06-video-to-prompt-migration.md) deferred object storage: DashScope caps a base64 video at 10MB while accepting 2GB behind a public URL, and dsh shipped no object store, so an oversized local video failed loud with the size, the limit, and an instruction to host the file. The deferred shape was a `ctx.mediaUpload` Service Definition with a provider mounted only where a store exists, and `inlineLocalVideo()` as the single seam that would call it — this change ships that block.

Douyin resolution had a second gap. The migration ported the API-based resolver from veFaaS, and rejected Mono's in-repo browser module because a Node process has no page issuing signed requests to intercept. That rejection stands for an API-only process, but a real browser resolves what the HTTP fetch cannot: `video-resolve-douyin` now also drives an installed Chromium through playwright-core, so the page's own signed network traffic is observable from Node after all.

## Decision

- **`@deepseek-ai/dsh-media-upload`** is the Service Definition. It owns no storage knowledge: providers register through `registerProvider(provider)` (a duplicate id is rejected so a misconfigured composition fails at load), and `upload(request)` dispatches to the selected provider. `MediaUploadRequest` carries bytes, media type, optional file name and lifetime, and an abort signal; the response is the stored key and a fetchable URL.
- **`@deepseek-ai/dsh-media-upload-tos`** implements the seam for Volcengine TOS: a signed PUT stores the bytes and a short-lived presigned GET URL is returned. Signing is TOS's own scheme, pinned against the live `cn-shanghai` endpoint: algorithm `TOS4-HMAC-SHA256`, credential scope terminated by `request` (not `aws4_request`), `x-tos-date` / `x-tos-content-sha256` headers, and a signing key derived from the raw secret with **no** prefix — both AWS SigV4 and Volcengine's generic `HMAC-SHA256` are rejected by the service. A bucket is required at load (a composition decision), while credentials are the deployment's own environment (`TOS_ACCESS_KEY_ID` / `TOS_SECRET_ACCESS_KEY`; the first upload names the missing variable). `keyPrefix` scopes the shared bucket per deployment — the web-app patch uses `dsh/videos`.
- **`video-resolve-douyin`** gains a browser provider: `launchChromium` imports playwright-core lazily (a composition that never resolves a share page does not pay for the driver), drives the installed Chromium channel, watches the page's own committed requests, and downloads the ranked candidate through the browser context so cookies and `Referer` survive. It joins the existing API-based flow; byte-capping and candidate ranking are unchanged.
- **`tool-video-to-prompt`** hands bytes to the vendor through `mediaUpload` only when the base64 payload would exceed the request ceiling: small clips stay inline (no round trip, no bytes at rest), and over-ceiling bytes become an uploaded URL whose lifetime is the call budget plus `UPLOAD_URL_GRACE_SECONDS` (300s) so the vendor's fetch inside the completion request never expires. Without a mounted seam the old loud failure with the size, the limit, and the workaround remains.
- The **web-app bundle** mounts `media-upload` and `media-upload-tos` by default (bucket `video-plugin`, region `cn-shanghai`, key prefix `dsh/videos`); the composition loads without keys, so a deployment without a store keeps the inline-only behavior.

## Alternatives considered

- **Upload every clip.** Rejected: the vendor reads a data URL just as well, and uploading everything puts every analyzed video at rest and adds a round trip for nothing.
- **Sign with AWS SigV4 or Volcengine's generic scheme.** Rejected by the live endpoint itself — `Unsupported Authorization Type`.
- **Re-use the API-only Douyin resolver for everything and skip the browser.** Kept as the default path; the browser provider exists only as the page-driven fallback the API fetch cannot produce.

## Consequences

An oversized local or share-page video now analyzes behind a presigned URL instead of failing. The URL carries a bounded lifetime, so a failed queue wait past the grace period fails loud rather than silently. Session and UI payloads keep the compact source label (`data URL`, `本地视频`, or the http(s) URL) — megabyte data URIs never cross the WebSocket mux. The migration note's deferred block is delivered; this note is its authority and records the TOS signing facts that must not be changed against the live service.

Coverage: `media-upload.spec.ts` pins duplicate-id rejection and dispatch; `sign.spec.ts` asserts the TOS wire contract against known vectors and `provider.spec.ts` the store flow; `browser.spec.ts` drives the page-shaped fixture; `tool-video-to-prompt.spec.ts` covers both sides of the inline/upload threshold, the no-seam fallback, and the URL lifetime derivation. The web-app patch layers mount through the shared composition gates.