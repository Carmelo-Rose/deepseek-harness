# @deepseek-ai/dsh-client-ui-image2

English | [中文](README.zh.md)

The Image2 surface, browser half: the keyed `generate_image` toolview — a summary row plus the committed-image gallery with lightbox preview and per-image download — over the conversation service's session-authorized image resolver. Later slices add the dedicated Image2 composer mode (chip, dock, structured dual slots, send interception, history) over the `image2` Host Remote.

## Slots

| Slot | Kind | Role |
|---|---|---|
| `tool.call.toolview` (key `generate_image`) | keyed | Replaces the generic tool row for `generate_image` calls: running/ok/partial/failed/error/stopped row states, the gallery of committed attachments, and the failed-slot list. |

The gallery reads only durable `tool/result.meta` (attachment references; never `data:` URLs) and resolves bytes through `ctx.conversation.resolveImage`, so rendering stays a pure projection of the session log.

## Model Experience

None, as this is a browser-side presentation layer over durable tool results; dsh-tool-generate-image owns the model-visible schema and result.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- **Gallery-only scope today**: the Image2 composer mode (chip, dock, dual slots, send interception, history sheet) ships in later slices; this package currently renders only the tool-result gallery.
- **Meta is authoritative**: images missing from a settled result's meta (window truncation, malformed entries) simply do not render; the row never falls back to guessing attachment ids.
- **No streaming progress**: the tool call is one settled result; intermediate slot states arrive only after the call ends.
