---
kind: upgrade-guide
description: "The product-pipeline kernel no longer registers the `/product-set` composer command; runs start from the chip or an ordinary message."
---

# The `/product-set` composer command is removed

English | [中文](guide.zh.md)

## Change

In v0.2.1-alpha.1, `@deepseek-ai/dsh-product-pipeline` registered `/product-set <relativePath> [workflowId]` through the composer's commands registry in every composition that provided that service, including the [Web overlay](../../../../examples/web-cordis/product-pipeline.cordis.yml) and the headless overlay. Typing it started a run and answered 商品套图已开始生成；完成后可在聊天记录中打开输出文件夹。; an omitted `workflowId` used the built-in hat template.

The next release registers no command. Starting a run from a conversation goes through the **商品套图** chip, whose user message the [`product_set`](../../../../packages/media/tool-product-pipeline/README.md) tool turns into a background job, or through the Remote `start`/`cancel` pair for non-Web callers ([kernel README](../../../../packages/media/product-pipeline/README.md)).

## Migration

1. In the composer, open the **商品套图** chip, pick the product folder and generation range, and send; the agent calls `product_set` and the run continues as before. Typing `/product-set 123` no longer starts anything.
2. Without the chip, or from a script, send the ordinary message `请制作商品套图：123`, or call `@Remote('start')` on the `productPipeline` namespace with `relativePath` and an optional `workflowId`; `cancel` still aborts a live job.
3. Confirm: the composer command menu no longer lists `product-set`, and a chip- or message-started run still ends with the usual completion text plus the published directory or the ZIP download link.