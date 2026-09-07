---
description: "Volcengine TOS provider for the media-upload seam: a signed PUT into a private bucket answered with a short-lived presigned URL, for maintainers composing large media input."
kind: "package-reference"
---

# @deepseek-ai/dsh-media-upload-tos

English | [中文](README.zh.md)

The Volcengine TOS `MediaUploadProvider`: a signed PUT into a private bucket, answered with a short-lived presigned URL. It contributes to [`ctx.mediaUpload`](../media-upload/README.md) without owning the service.

## Summary

`dsh-media-upload-tos` stores bytes in a Volcengine TOS bucket and hands back a URL an inference vendor can fetch for a bounded window. The bucket stays **private**: a public-read object is readable by anyone who ever saw the URL, forever, while a presigned GET is readable for as long as the request needs and then stops. Signing is implemented here directly — around sixty lines against `node:crypto`, no vendor SDK — because TOS's scheme is a small, stable V4 variant and a dependency would be larger than the thing it wraps. Mount it with the seam; its only consumer today is [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.md). No runtime invariant companion is published; the package registers one provider with no independent event sequence or mutable data relation.

## Table of Contents

- [Provider](#provider)
- [The TOS signature](#the-tos-signature)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="provider"></a>
## Provider

| Member | Behavior |
|---|---|
| `id` | `tos` |
| `upload` | Signs and PUTs the bytes under a date-partitioned key, then returns a presigned GET URL valid for the requested lifetime. |

Failures are `MediaUploadError`s: `UNAUTHORIZED` for a missing credential variable or a 401/403 from the store, and `UPLOAD_FAILED` for any other refusal or a transport error, carrying the store's own response body. A caller abort is rethrown unchanged rather than reported as a store failure.

The object key is `<keyPrefix>/<YYYY>/<MM>/<DD>/<uuid>.<ext>`. The extension comes from the media type, falling back to the caller's file name suffix and then to `bin`; nothing else from the caller reaches the key. A user's file name is not ours to publish into a bucket URL, and a random name means two uploads of the same video never collide.

-----

<a id="the-tos-signature"></a>
## The TOS signature

TOS uses its own V4 variant. It is neither AWS SigV4 nor Volcengine's generic `HMAC-SHA256` scheme — the service answers both with `Unsupported Authorization Type` — and four details separate it:

| Detail | TOS | AWS SigV4 |
|---|---|---|
| Algorithm token | `TOS4-HMAC-SHA256` | `AWS4-HMAC-SHA256` |
| Scope terminator | `request` | `aws4_request` |
| Date / hash headers | `x-tos-date`, `x-tos-content-sha256` | `x-amz-date`, `x-amz-content-sha256` |
| Signing key seed | the raw secret | the secret prefixed with `AWS4` |

Signing the wrong one of these fails distinguishably: a bad terminator returns `AuthorizationHeaderMalformed` naming the terminal, while a prefixed key returns `SignatureDoesNotMatch`. Only `host`, `x-tos-content-sha256` and `x-tos-date` are signed; `content-type` rides along unsigned so a proxy that rewrites it cannot invalidate the request.

A presigned URL moves the same signature into the query string (`X-Tos-Algorithm`, `X-Tos-Credential`, `X-Tos-Date`, `X-Tos-Expires`, `X-Tos-SignedHeaders`, `X-Tos-Signature`) over an `UNSIGNED-PAYLOAD` canonical request. The key and the lifetime are both inside the signature, so a link cannot be repointed at another object or stretched to live longer.

-----

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `bucket` | *(required)* | Bucket every object lands in. Absent fails at load — a bucket is a composition decision, not an environment. |
| `region` | `cn-shanghai` | TOS region, used in the credential scope and the default endpoint. |
| `endpoint` | `tos-<region>.volces.com` | Endpoint host without the bucket. |
| `accessKeyEnv` | `TOS_ACCESS_KEY_ID` | Environment variable holding the Volcengine access key id. |
| `secretKeyEnv` | `TOS_SECRET_ACCESS_KEY` | Environment variable holding the Volcengine secret access key. |
| `keyPrefix` | `dsh/media` | Prefix every stored object lands under. Give dsh its own when the bucket is shared. |
| `expiresSeconds` | `3600` | Lifetime of the presigned URL when the caller names none. |
| `timeoutMs` | `120000` | Per-request timeout. |

```yaml
- id: media-upload
  name: '@deepseek-ai/dsh-media-upload'

- id: media-upload-tos
  name: '@deepseek-ai/dsh-media-upload-tos'
  config:
    bucket: my-bucket
    region: cn-shanghai
    keyPrefix: dsh/videos
```

Credentials are read per upload, not at load: this provider ships inside a shared bundle that must stay loadable without them, so a composition with no key still comes up and the first upload fails naming the variable to set. They never appear in configuration — only the variable names do.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through whichever consumer uploads media; this package registers no prompt, schema, or result text of its own.

#### KV Cache effect

None. The provider performs no request assembly.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Nothing reclaims an object**: an uploaded video stays in the bucket after its URL expires. The presigned link stops working, but the bytes remain and cost storage. A lifecycle rule on the bucket is the deployment's job today; the seam has no delete.
- **Volcengine TOS only**: another store needs its own provider. The signing here is TOS's variant and does not generalize to S3 or OSS by changing a host.
- **Whole payload buffered**: the PUT sends a `Uint8Array` the caller already holds, so peak memory is the file size. TOS multipart upload would remove that ceiling and is not implemented.
- **No integrity echo**: the provider does not compare the store's returned ETag against the payload digest, so a silently truncated PUT accepted with a 200 would not be caught here.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`src/sign.ts` is pure and dependency-free (beyond `node:crypto`) so the whole wire contract is testable against fixed vectors with no network; `src/provider.ts` owns every fetch. Keep that split — it is what makes a signature change diagnosable.

The four signature facts in the table above were established against the live `cn-shanghai` endpoint rather than from documentation, because the published signing page did not render its body. `tests/sign.spec.ts` pins each of them individually, so a future edit that quietly drifts toward AWS conventions fails a named test instead of a 403 in production.

The presigned URL is signed from the **same instant** as the upload, not from when TOS answered: the lifetime the consumer asked for is measured from when it asked.

</details>
