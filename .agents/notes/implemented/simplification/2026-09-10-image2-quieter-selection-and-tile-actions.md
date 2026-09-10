# Agent Note: Image2 quieter selection and tile actions

Status: implemented

English | [中文](2026-09-10-image2-quieter-selection-and-tile-actions.zh.md)

## Problem

The feed-wide selection dock spanned most of the viewport above the composer and obscured generated images. Each idle image also kept a corner overflow button visible even though direct image clicks and the hover actions already covered the routine paths.

## Decision

`packages/client/ui-image2` aligns the fixed selection dock to the lower right and sizes it to its contents. The continue action keeps its label; download and clear use compact icon buttons with localized accessible names and tooltips.

Committed tiles do not render an overflow menu. Fine pointers reveal the existing continue and download buttons on hover or keyboard focus; coarse pointers keep those direct buttons visible. Clicking the image remains the open-original path.

## Alternatives considered

- **Keep the full-width fixed dock:** rejected because unused horizontal space increased obstruction without improving selection actions.
- **Move the dock into each job card:** rejected because one selection can span multiple job cards and still needs one action owner.
- **Remove the touch action path with the overflow menu:** rejected because touch users still need direct continue and download controls.

## Consequences

The dock remains visible across the feed but covers only its compact action area. Per-image information no longer has a separate menu command; dimensions remain available on hover or keyboard focus, and the lightbox remains available by clicking the image. Component tests pin the absence of the overflow control and the direct action paths.
