# @deepseek-ai/dsh-client-ui-image2

English | [中文](README.zh.md)

The Image2 surface, browser half: the keyed `generate_image` toolview (summary row, committed-image gallery, lightbox, download) plus, when the Host mounts `image2`, the composer-mode pill, template card rail, structured dual slots, Send interceptor, job Conversation Node, history sheet, and reverse-prompt handoff. Client code talks to the Remote only through `@deepseek-ai/dsh-api-remotes/client`.

## Slots

| Slot | Kind | Role |
|---|---|---|
| `tool.call.toolview` (key `generate_image`) | keyed | Replaces the generic tool row for `generate_image` calls: running/ok/partial/failed/error/stopped row states, the gallery of committed attachments, and the failed-slot list. |
| `conversation.input.left` | list | Generate-image mode pill: template / aspect / count menus and exit. Hidden when this nested plugin is not composed (Host `image2` missing). |
| `conversation.input.dock` | list | Template card rail (UI default aspect `9:16`) and history sheet. |
| `conversation.input.attachments` | chain | Structured dual slots when `owner.presentation.kind` is `structured`; otherwise the default rail. |
| `conversation.chat.node` (key `image2-job`) | keyed | Live/settled Image2 job: gallery, lightbox, download, soft stop. |
| `tool.call.imagePrompt.actions` | list | “Use this prompt to generate”: fills the composer draft and turns the mode on; does not attach the source image. |

The toolview gallery reads only durable `tool/result.meta` (attachment references; never `data:` URLs) and resolves bytes through `ctx.conversation.resolveImage`. Job Nodes replay ignorable `image2/job-*` checkpoints. Mode state persists per session as `dsh.image2.mode`. Send while the mode is on calls `remote.image2.generate` and does not enter the agent loop.

## Model Experience

None, as this is a browser-side presentation layer over durable tool results and ignorable Image2 job events; dsh-tool-generate-image and dsh-image2-mode own the Host faces.

#### KV Cache effect

None.

## Known Limitations and Deferred Work

- **Meta is authoritative for the toolview**: images missing from a settled result's meta (window truncation, malformed entries) simply do not render; the row never falls back to guessing attachment ids.
- **No streaming progress on the tool call**: the chat tool is one settled result; live slot states belong to the Image2 job Node.
- **History is workspace-level**: deleting a Session does not cascade into Image2 history rows.
- **No product-set / subject-library / seed / negative / `templateId` on the tool schema**: templates compile only in this client.
