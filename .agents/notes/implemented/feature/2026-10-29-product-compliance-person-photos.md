# Agent Note: Person-photo watermark inspection

Status: implemented

English | [中文](2026-10-29-product-compliance-person-photos.zh.md)

## Problem

The original inspection sheet asks for model approval, portrait authorization, and proof of AI generation. A later business instruction replaces those model-specific checks with a visible “AI生成” watermark at the bottom-right of each person photo. One detail image can contain several separate photos, so checking the image's overall corner can miss an unmarked photo.

## Decision

Inspect each distinct person photo at its own bottom-right corner. Several people in one photo share one check; separate photos in a composite are checked independently. Photo boundaries and watermark observations are retained as image evidence. A cropped, unclear, or unlocated photo remains pending human review. Ordinary people do not trigger the superseded model-approval, portrait-consent, or AI-proof checks. Trademark, IP, and explicit endorsement authorization remain separate checks.

## Alternatives considered

**Keep the original model-proof checks.** The later instruction explicitly replaces them. It lost.

**Check only the whole image corner.** A watermark in one photo would conceal a missing watermark in another. It lost.

## Consequences

- The watermark is a company labeling rule; the detector does not infer whether a person is real or AI-generated.
- Segmentation and text recognition can be uncertain, so reports retain a manual-review result when the photo or corner cannot be confirmed.
- Earlier reports keep their saved results; new inspections use the current rule.
