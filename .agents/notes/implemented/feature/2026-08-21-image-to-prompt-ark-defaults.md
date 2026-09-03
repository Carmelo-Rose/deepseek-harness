# Agent Note: Image-to-prompt Ark defaults

Status: implemented

English | [中文](2026-08-21-image-to-prompt-ark-defaults.zh.md)

## Problem

The `image_to_prompt` plugin defaulted to DashScope `qwen-vl-max` and required `$VISION_API_KEY`. A local Web composition mounted the tool without that env var, so reverse-prompt turns failed loud and the session chat model (often itself a vision model) then wrote a fallback prompt. Testers needed a working default vision route and a still-visible tool error when that route fails.

This note owns those defaults. The original port decision remains [the vision-call note](2026-08-21-image-to-prompt-vision-call.md). Post-success dialog reply is owned by [the dialog-reply note](../bug-fix/2026-08-21-image-to-prompt-dialog-reply.md).

## Decision

`packages/media/tool-image-to-prompt` defaults `baseUrl` to `https://ark.cn-beijing.volces.com/api/v3` and `model` to `doubao-seed-1-6-vision-250815`. Config `apiKey` is optional:

- a non-empty `apiKey` wins;
- else a non-empty `$apiKeyEnv` (default `VISION_API_KEY`);
- else, when `apiKey` was omitted, a test-only literal key compiled into the package;
- an explicit empty `apiKey` disables that built-in key and throws if the env var is empty, so fixture compositions stay isolated.

The literal key is a local testing convenience and must be replaced before production. Public catalogs and READMEs describe the rule and do not reprint the secret.

`message.content` may be a string or an array of `{ type, text }` parts; only `type === 'text'` parts are joined.

When `imageUrl` is omitted, `execute()` reads the latest user-message image from `exec.agent.session.deriveMessages()` through `ctx.attachments` and sends a `data:` URL. An explicit `imageUrl` must be http(s) or `data:`. That vendor `data:` URL is request-local: `presentationMeta` and the result card persist the prompt only ([omit-data-url note](../bug-fix/2026-08-21-image-to-prompt-omit-data-url-meta.md)).

The plugin stays out of `dsh-base`. A profile that wants the tool still adds one `cordis.yml` line.

The built-in key fallback and the Web-composition decision are superseded by the [Web promotion note](2026-09-03-image-to-prompt-web-promotion.md). The Ark endpoint and model defaults remain owned here.

## Alternatives considered

- **Keep DashScope defaults and only set Ark in a local patch** — rejected: the requested default reverse-prompt path is this Ark vision model, not a machine-local overlay.
- **Ship the key only in `$DSH_HOME/cordis.patch.yml`** — rejected for this testing phase because omitting plugin config would still miss the key; the built-in fallback is the requested convenience. Production must still replace it.
- **Mount the tool into `dsh-web-app`** — rejected: the original port keeps the package optional so keyless default compositions do not advertise it.

## Consequences

Local Web testing can reverse-prompt through Ark without setting `VISION_API_KEY`. Fixture and snapshot compositions pass `apiKey: ''` plus a fixture env var so they never send the built-in key. A successful reverse-prompt continues to the session chat model ([dialog-reply note](../bug-fix/2026-08-21-image-to-prompt-dialog-reply.md)); a failed one still surfaces the red tool error. The compiled test key is a secret in source and must be rotated before any public release.
