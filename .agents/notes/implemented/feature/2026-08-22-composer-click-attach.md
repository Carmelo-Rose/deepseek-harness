# Agent Note: Composer click attachment for images and plain-text files

Status: implemented

English | [中文](2026-08-22-composer-click-attach.zh.md)

## Problem

The composer accepted images through paste and document drop, but its leading plus button had no attachment action or plugin row extension point. The image-only drop path also rejected text files before the draft could use them.

## Decision

The plus button opens a Menu with “Upload attachment” and “Commands” rows. “Upload attachment” closes the Menu and opens one hidden native multiple-file input. “Commands” closes the Menu and opens the existing slash `MenuView`; the row uses the same 16px terminal-prompt `>_` glyph as the current command action. The Menu renders the session-scoped `conversation.input.plus` list slot, whose rows receive `{ close, locked }`.

Picker, document drop, and clipboard file items use one classifier. PNG, JPEG, WebP, and GIF remain browser-owned draft images. Accepted plain-text files are read as UTF-8 and inserted into the ordinary draft with filename delimiters. PDF, DOCX, and other binary files are rejected locally. The anchored portal Menu prefers placement above its trigger and flips below when space is insufficient.

### Content model

Text files do not add a prompt content type, attachment-store entry, or rail item. Their bytes become normal prompt text before submission. Images retain the existing preview, limit, and base64 image-block path. This keeps the model-facing content vocabulary at `text | image`.

### Command behavior

The plus button’s “Commands” row and typing `/` open the same ui-input-trigger slash overlay. Image2 retains its structured image slots; the common attachment path still sends accepted images through the existing image intake callback.

## Alternatives considered

**Parse PDF or DOCX in the composer.** The web client has no authoritative parser, extraction policy, or durable content representation for these formats. Accepting them would imply a capability that the model request cannot faithfully carry.

**Create a generic file attachment type.** A generic rail would need host storage, serialization, model content semantics, and replay rules. Plain text needs none of those because the existing draft text path already owns its submission semantics.

**Open the picker directly from the plus button.** A direct picker leaves no visible path to the existing command overlay and no list slot for later plugin rows. The Menu keeps attachment and command actions distinct without copying slash-command UI.

## Consequences

The composer exposes attachment and command actions from one predictable entry point. Supported images enter the existing image rail, and supported text enters the draft at the selection. Unsupported or oversized files leave both unchanged and show localized feedback. The `>_` glyph makes the command action visually distinct from the paperclip without implying a code-editor mode.

Text decoding remains browser-owned and text insertion can produce a large draft. The existing `imageLimits.maxImageBytes` projection bounds text files when available. The feature does not parse documents, retain text-file metadata, or expose text in the image rail.

## Verification

The picker, drop target, and clipboard classify the same image and text allowlists. Regression coverage checks attachment selection, menu opening, command-overlay delegation, slot registration, text-file feedback precedence, and portal Menu repositioning. Browser verification confirms the rebuilt 3082 Web output renders the terminal-prompt icon beside “Commands”.

## Related work

This implementation supersedes the file-picking follow-up in [the web multimodal image-input note](../../archived/feature/2026-07-22-web-multimodal-image-input-and-durable-attachments.md). That note continues to defer PDF, generic binary files, audio, and video.
