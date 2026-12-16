---
description: "The model-facing `generate_image` tool: generates images through the shared image-generation kernel over the MONO_IMAGE vendor, for users and maintainers choosing or configuring model-driven image generation."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-generate-image

English | [中文](README.zh.md)

The model-facing `generate_image` tool: generates images through the shared [`ctx.imageGeneration`](../image-generation/README.md) kernel over the MONO_IMAGE vendor. The tool resolves model arguments plus recent session attachments into one kernel request, waits in the foreground until every variant slot ends (the model needs the outcome to narrate it), and returns a compact canonical value — images by attachment reference, never image content. Vendor endpoint configuration lives on the `image-generation` service, not here.

## Summary


Give the model the `generate_image` tool: one call turns its prompt, aspect ratio, variant count, and optional reference images into one request against the shared [`image-generation`](../image-generation/README.md) kernel. It resolves recent session attachments alongside its arguments, waits in the foreground until every variant slot ends, and answers with a compact value that names committed images by attachment instead of embedding them, reporting each slot's image or its failure. When the model omits reference images, it sends the latest up-to-6 user-attached session images. Vendor endpoints are configured on the kernel, not here.

## Table of Contents

- [Tool](#tool)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="tool"></a>
## Tool

| Tool | Args | Behavior |
|---|---|---|
| `generate_image` | `prompt` (required), `model` (optional `nano-banana-2.1` or `nano-banana-3`, otherwise the configured kernel default), `imageSize` (optional `1K` / `2K` / `4K`. Nano Banana 2.1 defaults to 2K), `aspectRatio` (optional enum, defaults `1:1`), `variants` (optional enum `1/2/4/6/8`, defaults `1`), `referenceImageUrls` (optional, at most 6 http(s) URLs or absolute png/jpeg/webp paths) | An ordinary edit of several references sends one kernel request with one reference per slot and the same prompt, so the sources run in parallel inside the tool budget; `variants` is ignored and each source image yields one image. `perImage` is true, `variants` is the source count, and `sources` lists every source image. `images` keeps only successes, each with `sourceIndex`; it is not a position map. A failed slot stays at its source index and does not affect the others. A request the kernel rejects before any slot runs fails the whole call, as a joint request does. `not-run` only appears on results recorded by the earlier sequential version. A prompt where one image acts on another (try-on, placing a product into a scene, style reference) stays joint. An explicit poster or shared reference stays joint even when it also names versions, and `variants` is that request's total output count. “分别出两版” alone, an ordinary edit that also asks for versions, or an edit mixed with a composite throws `ask_user_question` guidance and does not call the vendor. Omitted `referenceImageUrls` still reuse the latest user images. |

-----

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `toolFeature` | omitted | Host-only registration activated for the Agent turn whose prompt carries the matching feature; omission registers normally. |
| `timeoutMs` | `180000` | Cooperative tool-call budget (ms), sized for parallel slots plus per-slot retries; attached as `ToolDefinition.timeoutMs`. |

```yaml
- id: image-generation
  name: '@deepseek-ai/dsh-image-generation'
  config:
    baseUrl: !!js process.env.MONO_IMAGE_BASE_URL
    apiKeyEnv: MONO_IMAGE_API_KEY

- id: tool-generate-image
  name: '@deepseek-ai/dsh-tool-generate-image'
```

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`generate_image` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-generate-image). With `toolFeature` configured, only the Agent turn selected by the prompt receives this schema; ordinary input, turn completion, and disposal remove access. See [feature tool registration](../../core/tools/README.md).

#### Token effect

Fixed schema cost per request while the tool is registered and unscoped.

#### KV Cache effect

Prefix-stable while the schema is unchanged. Config-driven `timeoutMs` changes or plugin lifecycle may invalidate reuse from the first changed schema token.

### Tool result

#### What the model sees

A successful call returns a text summary (`render`): generated count, per-image sizes, and each failed slot's reason — never an image block, because attachments ride every later request of the session and a non-vision route would be poisoned by them. The canonical value carries the same facts by attachment reference. Persisted `tool/result.meta` stores only small fields (attachment ids, aspect ratio, slot facts); `data:` URLs never appear. A full failure still resolves with the summary so the model can narrate the reasons; kernel validation failures and an unconfigured vendor (missing `baseUrl` or API key) return `Error: <message>` with `isError`, so the session model may continue. The tool never calls `concludeTurn()`.

#### Token effect

Only the retained result or error adds tokens; resent until compaction.

#### KV Cache effect

Append-only; the result follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **No template layer here**: Workbench Image2 templates compile to prompt text plus reference images in the Image2 UI; `templateId` never enters the model-facing schema.
- **Each-image reading** — an ordinary edit of several references gives each source image one output, whatever `variants` says. An explicit composite, poster, or shared reference stays joint. A version count without those phrases, or a conflict, tells the model to call `ask_user_question` and generates nothing.
- **Foreground wait**: `execute()` blocks until every slot ends; long vendor polls make the call duration the slot budget, not a streaming surface.
- **Auto-references are newest-first**: omitted `referenceImageUrls` takes the latest up-to-6 user-attached images in chronological order, matching the Workbench tool contract.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

A thin tool over the shared `image-generation` kernel; base URL and API key config live on that service, not here. Revisit the foreground slot wait and the newest-first attachment resolution if the kernel ever gains a streaming or background surface.

No runtime invariant companion is published; the package registers one stateless tool whose outputs are the tool-call events the registry owns plus attachments the store owns.

</details>
