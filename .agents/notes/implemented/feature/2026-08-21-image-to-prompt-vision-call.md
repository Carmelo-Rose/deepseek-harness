# Agent Note: Image-to-prompt vision call fills the existing plugin

Status: implemented

English | [中文](2026-08-21-image-to-prompt-vision-call.zh.md)

## Problem

The `packages/media/tool-image-to-prompt` scaffold shipped Cordis registration, config, schema, and presentation but left `callVisionApi()` as a throwing stub. The product-facing image reverse-engineering business already ran on the `trae` branch (as the workbench `tool-image-to-prompt` package there), but that branch also bundles creation-tools assembly (image generation, a toolbox GPU gateway, and a Web creation menu) that this harness does not want.

## Decision

Port only the tool business into the existing `packages/media/tool-image-to-prompt` package; do not copy the workbench group or its creation-tools bundle. The plugin stays an optional single-purpose tool package: a profile that wants it adds one `cordis.yml` line, and it is NOT mounted into `dsh-base` (avoid advertising the tool in keyless environments; trae later made the same tools an optional bundle).

### The ported call

`callVisionApi()` issues `POST {baseUrl}/chat/completions` with `Authorization: Bearer`, a fixed Chinese reverse-engineering instruction, and the image URL as `image_url` content (plus the optional `focus` text). Config merges both branches' fields, all changeable from `cordis.yml`:

| Field | Default |
|---|---|
| `baseUrl` | `https://ark.cn-beijing.volces.com/api/v3` |
| `apiKey` | omitted (then `$apiKeyEnv`, then a test-only built-in key) |
| `apiKeyEnv` | `VISION_API_KEY` |
| `model` | `doubao-seed-1-6-vision-250815` |
| `maxTokens` | `1024` |
| `timeoutMs` | `120000` |

The fetch sets `redirect: 'error'` (matching `dsh-web-search-exa`). An abort is rethrown unchanged so cancellation is not rewritten as a vendor failure. The vendor JSON is validated by a Schemastery schema before `choices[0].message.content` is read — no `as ChatCompletion` type assertion. `message.content` may be a string or an array of `{ type, text }` parts. The tool argument `language` from the scaffold is replaced by `focus`: the instruction always yields one Chinese prompt, and `focus` appends a "特别侧重" line. Missing key (explicit empty `apiKey` and empty env), non-2xx status, unprocessable or invalid-JSON body, and empty completion all throw, so the registry marks the call `isError`. A successful call leaves the turn open so the session chat model can reply ([dialog-reply note](../bug-fix/2026-08-21-image-to-prompt-dialog-reply.md)). Endpoint and key details are owned by [the Ark reverse-prompt defaults note](2026-08-21-image-to-prompt-ark-defaults.md).

### Testing

The package unit tests mock `fetch` and pin the request body, the validated response path, and every failure branch, including redirect rejection, invalid JSON, and abort rethrow. A REAL Loader composition test boots the plugin through the assembled app against a loopback vision fixture server. The assembled ACP snapshot scenario `vision` replays the model turn keylessly, re-executes the real HTTP fetch against the same loopback fixture, and pins the tool schema, transcript, and session log. Its tool-schema pin is unique; the system prompt is the default ACP `text-turn` pin because this overlay adds no prompt sections.

## Alternatives considered

- **Copy the workbench group wholesale** — imports creation-tools assembly, GPU gateway, and Web menu that are product assembly, not this tool's business.
- **Keep `language: zh|en`** — the trae instruction is fixed-Chinese, so the scaffold's language switch described behavior the port does not implement.
- **Mount into `dsh-base`** — advertises a key-dependent tool in keyless default compositions.

## Consequences

`packages/media/tool-image-to-prompt` is a complete standalone tool plugin under the new `media/` package group. The `docs/tool-catalog.md` / `docs/config-catalog.md` generators and their Chinese counterparts catalogue the schema and config. Loopback fixture tests pass an explicit empty `apiKey` so they never use the test-only built-in key.
