---
description: "Service Definition for the media-upload capability seam (ctx.mediaUpload): bytes a consumer holds turned into a URL some other party can fetch, for maintainers composing large media input."
kind: "package-reference"
---

# @deepseek-ai/dsh-media-upload

English | [中文](README.zh.md)

Service Definition for `ctx.mediaUpload`: a registry of storage providers that turn bytes a consumer holds into a URL some other party can fetch.

## Summary

An inference vendor cannot read this process's memory or this network's filesystem. Inlining bytes as a base64 data URL is the way around that for small payloads and **only** for small payloads: vendors cap the encoded request body far below what they accept behind a URL — DashScope allows 10MB inline against 2GB by URL for the same model — so anything larger has to be somewhere fetchable first. `dsh-media-upload` is that seam. Where "somewhere" is (which cloud, which bucket, public or presigned, how long it lives) is a deployment's decision, which is what makes this a seam rather than a helper. The service owns no storage knowledge and performs no I/O of its own. Mount it with one provider, such as [`dsh-media-upload-tos`](../media-upload-tos/README.md); its only consumer today is [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.md). No runtime invariant companion is published; the registry holds provider registrations with no independent event sequence or durable data relation.

## Table of Contents

- [Service](#service)
- [Selection](#selection)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="service"></a>
## Service

| Member | Signature | Behavior |
|---|---|---|
| `registerProvider` | `(provider) => () => void` | Registers one storage backend and returns its disposer. A duplicate id throws, so a misconfigured composition fails at load instead of storing through whichever registration happened to win. |
| `available` | `boolean` | Whether an upload would dispatch. A consumer reads this **before** choosing between inlining and uploading, so a composition with the seam mounted but no usable provider answers false rather than failing a call later. |
| `upload` | `(request) => Promise<UploadedMedia>` | Stores one file through the selected provider. Throws `MediaUploadError('NO_PROVIDER')` when none is selected. |

A `MediaUploadRequest` carries `data`, its `mediaType`, an optional `fileName` (a hint for the stored object's extension, never a promise that the name survives), an optional `expiresSeconds`, and an optional `signal`. `UploadedMedia` returns the fetchable `url`, the provider-owned `key`, and `expiresAt` in epoch milliseconds or null. `MediaUploadError` classifies failures as `NO_PROVIDER`, `UNAUTHORIZED`, `UPLOAD_FAILED`, or `MEDIA_TOO_LARGE`.

`expiresSeconds` is the consumer's number because the consumer knows what has to happen while the link works — for `video_to_prompt` that is one vendor completion request. A provider may round it up but never down.

-----

<a id="selection"></a>
## Selection

Unlike [`ctx.videoResolve`](../video-resolve/README.md), an upload carries nothing a provider could claim: every store can accept any bytes, so there is no per-request answer to dispatch on. Selection follows the `dsh-web` idiom instead — a single registered provider auto-selects, and a composition with several pins one by id through `provider`.

A composition with two providers and no pin reports `available: false` and refuses to dispatch. That is deliberate: two stores and no choice is a composition mistake, and silently picking the first registered would put a user's media in whichever bucket happened to load first.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through whichever consumer uploads media; this package registers no prompt, schema, or result text of its own.

#### KV Cache effect

None. The seam performs no request assembly.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Upload only**: the seam stores and hands back a URL. It does not list, read back, or delete, so nothing here reclaims an object once the consumer is done with it — see the provider's own lifecycle note.
- **Whole payload in memory**: `data` is a `Uint8Array`, so a caller has already buffered the file. A streaming upload would need a different request shape; no consumer needs one yet.
- **No content addressing**: two uploads of identical bytes produce two objects. Deduplication would need a digest index the seam does not keep.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`available` exists because the consumer's decision is a *fork*, not a fallback: `video_to_prompt` sets its own byte ceiling from the answer, an order of magnitude apart in the two cases, before it reads a single byte. A consumer that could only find out by calling `upload()` would have to read the file first and then discover it was never allowed to.

The `data/users`-style privacy question does not arise here: the seam stores what a consumer hands it and returns where it went. Whether that object is world-readable is the provider's contract, and `dsh-media-upload-tos` deliberately keeps its bucket private.

</details>
