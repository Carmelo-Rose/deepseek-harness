---
description: "Web composer entry for preparing Dewu sourcing requests from mixed 1688 catalog and direct-product URLs."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-ui-dewu-sourcing

English | [中文](README.zh.md)

## Summary

This experimental Web plugin adds a **Dewu sourcing** chip to the conversation composer. It recognizes 1688 catalog and direct-product URLs in the editable draft, summarizes the batch, and writes a localized sourcing instruction before the links. The ordinary conversation path sends the request; `@deepseek-ai/dsh-experimental-tool-dewu-sourcing` owns category discovery, background Jobs, and reports.

No runtime invariant companion is published; the package owns one disposable browser slot registration and no Host event or mutable data relation. Deployments should compose it only where the Dewu sourcing tool and its LAN bridge dependencies are available.

## Use this package

Mount the package in a Web client beside `@deepseek-ai/dsh-experimental-tool-dewu-sourcing`. The example composition at [`examples/web-cordis/product-pipeline.cordis.yml`](../../../examples/web-cordis/product-pipeline.cordis.yml) includes both.

The focused chip accepts any number of editable lines. URLs whose host is `1688.com` or a subdomain are catalog sources unless their path ends in `/offer/<numeric-id>.html`; those detail URLs are canonicalized and deduplicated by offer id. Other HTTP URLs remain visible in the draft and appear as unsupported in the source menu.

The catalog limit starts at **server default**, so the Host tool's configured `defaultLimit` remains authoritative. Selecting 3, 5, 10, or 20 rewrites only the localized instruction line; it does not submit the message.

## Model Experience

Indirectly, through the ordinary user message. Once the draft contains a recognized source, the chip prepends a localized instruction telling the model to use the Dewu sourcing flow, apply the chosen per-catalog limit, and screen every direct-product URL.

#### KV Cache effect

None until the user sends the draft. The instruction and URLs then enter request history as an ordinary user message.

## Known Limitations and Deferred Work

- The chip validates and summarizes URLs but does not resolve categories in the browser. The model uses `alibaba_catalog` and asks once when a catalog exposes multiple categories.
- Direct-product execution requires an `ali-bridge` version that implements the batch detail-URL command consumed by the Host tool.
