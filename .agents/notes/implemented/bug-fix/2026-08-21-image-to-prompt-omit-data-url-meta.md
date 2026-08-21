# Agent Note: image_to_prompt does not persist vendor data URLs

Status: implemented

English | [中文](2026-08-21-image-to-prompt-omit-data-url-meta.zh.md)

## Problem

A successful `image_to_prompt` call that reads a user-attached session image encodes that image as a `data:` URL for the vision request. The plugin then copied that URL into `output.presentationMeta` and concatenated it into `presentResult` view content. Both payloads ride the live `session/event` mux frame and the durable `tool/result` event.

On a typical screenshot that produced a 0.5–1.8MiB `data:` URL. The live frame was large enough that the Web UI tool card stayed in its running state: the host had already appended `tool/result` and `turn/end`, and reopening the session (HTTP history) rendered the OUT text, but the in-page mux path never settled the card. Failed calls without a `data:` URL were a few hundred bytes and did settle live. The prompt itself is a few hundred characters; the image bytes were the only unbounded field.

This is separate from the provider-request image bound in [the request-level payload note](2026-08-18-request-image-payload-bound.md): that bound trims images in the *chat model* request. Here the extra bytes were on the *tool result* event and its live view.

## Decision

`packages/media/tool-image-to-prompt` still sends a `data:` URL to the vision endpoint when the call used a session attachment (owned by [the Ark defaults note](../feature/2026-08-21-image-to-prompt-ark-defaults.md)). That URL is request-local.

`output.presentationMeta` persists `{ prompt }` only. `presentResult` copies that prompt (or, when meta is missing, the model-facing result text) into the generic card and never reads an `imageUrl` field from meta. `presentCall.rawInput` and the canonical `value.imageUrl` use a compact label: the original http(s) URL, `session attachment`, or `data URL`. A `data:` payload is never written to the session event, the live view, or the canonical value.

## Alternatives considered

- **Keep http(s) `imageUrl` in meta, omit only `data:` URLs.** Rejected: the card already shows the prompt; duplicating a URL in meta and view is how the `data:` copy leaked. One compact label at call time is enough.
- **Raise or special-case a WebSocket frame-size cap.** Rejected: the bytes should not be on the result event. A transport cap would still leave a megabyte-scale durable log line.
- **Drop `concludeTurn()` instead of shrinking the result payload.** Rejected for this leak: a small meta still leaves the card loading if the `data:` URL remains. Dialog reply after success is owned by [the dialog-reply note](2026-08-21-image-to-prompt-dialog-reply.md).

## Consequences

New successful reverse-prompt turns persist a small `tool/result` (prompt text plus `{ prompt }` meta). The Web tool card can settle from the live mux frame. Existing session logs that already stored a `data:` URL in meta still replay: `presentResult` ignores `meta.imageUrl` and reads `meta.prompt`. The vendor request is unchanged.

## Testing

Package unit tests assert that a session-attachment success and an explicit `data:` argument still POST the `data:` URL to the vision fixture, while `value.imageUrl` / `meta` stay compact and `presentResult` does not echo a `data:` payload from legacy meta. The ACP `vision` snapshot already pins `tool/result.meta` to `{ prompt }` only.
