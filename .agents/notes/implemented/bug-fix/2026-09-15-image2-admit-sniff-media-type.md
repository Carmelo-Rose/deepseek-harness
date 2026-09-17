# Agent Note: Image2 admit uses sniffed media type

Status: implemented

English | [中文](2026-09-15-image2-admit-sniff-media-type.zh.md)

## Problem

Sending an Image2 run (including the scarf studio-fold template with its compiled pose JPEG) failed with Host `IMAGE_TYPE_MISMATCH` (`Declared image type does not match its bytes.`), folded by Gateway into `gateway/internal`. The toast only showed the code. Browser `File.type` often follows a renamed extension, while Host admission checks the declaration against decoded bytes.

## Decision

**Serialize draft images with a magic-byte sniff.** `ConversationController.encodeImage` prefers PNG/JPEG/GIF/WebP signatures over `File.type`, falling back to the browser MIME only when the signature is unknown. The [scarf pose JPEG](../feature/2026-09-15-image2-scarf-studio-fold-template.md) is re-encoded as metadata-free sRGB JPEG so admission does not depend on EXIF-bearing source bytes.

**Surface the Host message on Image2 generate failure.** `submitImage2` shows `error.message` when present, so a type mismatch is readable instead of bare `gateway/internal`.

**Name re-attached history images from `ref.mediaType`.** `attachImages` no longer defaults the filename to `image.png` for every media type.

## Alternatives considered

**Trust `File.type` and tell operators to rename files.** Rejected: ecommerce flat-lays routinely arrive with the wrong extension.

**Auto-correct on the Host when declaration and bytes disagree.** Rejected for this change: admission already owns the check; fixing the wire declaration keeps every upload path honest.

## Consequences

- A JPEG body labeled `image/png` (or the reverse) now admits on Image2 and ordinary prompt sends.
- Image2 generate failures that carry a Host message show that text in the composer toast.
- History “use as reference” drafts keep a filename extension that matches the stored media type.

## Testing

`packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` pins sniffed `image/jpeg` for JPEG bytes with `File.type: image/png`. `packages/client/ui-image2/tests/composer.client.spec.tsx` pins generate failure text preferring `error.message` over `error.code`.
