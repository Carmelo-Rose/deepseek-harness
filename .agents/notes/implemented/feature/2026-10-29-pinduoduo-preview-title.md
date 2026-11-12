# Agent Note: Pinduoduo buyer-preview title

Status: implemented

English | [中文](2026-10-29-pinduoduo-preview-title.zh.md)

## Problem

The [decoration-preview inspection](2026-10-27-pinduoduo-preview-compliance.md) stops at the product-parameter heading. Its image stack does not expose a separate product title, so title claims such as sun protection can be missed.

## Decision

The inspection also reads the title and product ID from the `goods.html` buyer-preview iframe. It accepts the title only when that ID matches the requested merchant link. It does not read SKU or parameter fields from that iframe. The decoration-preview image stop remains unchanged.

## Alternatives considered

**Read every buyer-preview field.** That would extend the inspection into SKU and parameter content beyond the requested title. It lost.

**Read the merchant form.** The form is not the buyer preview and can contain editing-only content. It lost.

## Consequences

- A missing, incomplete, or mismatched buyer preview leaves the title marked unchecked.
- Existing reports keep their original results; a new inspection applies the current scope.
