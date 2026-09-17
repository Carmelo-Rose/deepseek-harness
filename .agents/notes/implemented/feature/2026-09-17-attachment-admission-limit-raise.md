# Agent Note: Raise local attachment image admission defaults

Status: implemented

English | [中文](2026-09-17-attachment-admission-limit-raise.zh.md)

## Problem

Product photo uploads for Image2 (and other attachment consumers) were refused when a source exceeded the shipped per-side or byte caps (`IMAGE_DIMENSION_TOO_LARGE` / `IMAGE_TOO_LARGE`). Studio and phone originals routinely exceed the previous 8192 px / 20 MiB defaults, so artists had to pre-shrink before Send even though admission already normalizes for model requests.

## Decision

Raise `@deepseek-ai/dsh-attachment-local` source-admission defaults only:

| Field | Previous | New |
|---|---|---|
| `maxImageBytes` | 20 MiB | 100 MiB |
| `maxMessageImageBytes` | 200 MiB | 500 MiB |
| `maxImagePixels` | 64,000,000 | 268,435,456 |
| `maxImageDimension` | 8192 | 16384 |

Normalization budgets (`normalizedImageMaxPixels` 2048×2048, `normalizedImageMaxDimension` 8192, `normalizedImageMaxBytes` 4 MiB) stay unchanged: larger sources are still downscaled for durable storage and later model/Image2 routes. Limits remain deployment-configurable; Image2 does not hard-code a separate ceiling or force a model from these caps — the composer sends the live model selection (except the transparent-background template, which still requires sunburst for alpha).

`/api/file` display serving continues to reuse `imageLimits.maxImageBytes`, so its refusal threshold follows the same raise.

## Alternatives considered

**Deploy-only cordis.yml override.** Sufficient for one host, but every Image2 artist path hit the same refusal; the product default needed to move with them.

**Raise normalization budgets with admission.** Rejected for now: model request size and decode cost stay bounded by the existing normalized targets; enlarge those only when a vendor path proves it needs larger retained rasters.

**Auto-resize at the browser before upload.** Useful UX later; does not replace Host admission as the authority, and silent client downscale would hide oversize originals from review.

## Consequences

Oversized studio stills can attach without a manual shrink. Peak decode memory and upload time rise with the new caps; watch Host OOM and slow Sends. The HTTP carrier default `maxRequestBodyBytes` is 768 MiB so the default 500 MiB aggregate still fits after base64 expansion; a gateway tenant overlay that replaces Connection `config` must restate `trustedHosts` together with that cap. The markdown-images e2e oversized fixture must exceed the new byte default. Config catalog JSDoc and attachment subsystem prose track the new numbers.
