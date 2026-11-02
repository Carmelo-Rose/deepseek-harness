---
kind: upgrade-guide
description: "SKU 生成需要能够区分商品款式的视觉分类器。"
---

# 配置 SKU 视觉分款

[English](guide.md) | 中文

## 变更

SKU 生成通过整组原图中的帽体底色、logo 颜色、图案和文字识别款式，不再仅凭整件商品的平均颜色合并款式。新的 SKU 任务需要配置 `angleVision*` 所指的原图视觉接口及凭据，`range: sku` 和本地主图部署也适用。凭据缺失或款式待确认时，SKU 不发布并保留原有 SKU 文件。详情页的颜色分组不变。

## 迁移

1. 在 product-pipeline 部署中启用 `angleVisionEnabled`，配置 `angleVisionBaseUrl`、`angleVisionModel` 及 `angleVisionApiKeyEnv` 所指凭据。模型必须支持多张图片参考。按整组原图检查 `skuVisionMaxImages`（默认 60）和 `skuVisionMaxTokens`（默认 4096）。
2. 为底色相近但 logo 或图案不同的商品启动新的 SKU 任务，为每款提供可看清款式的完整正面或斜面原图。已有完成任务保留保存的成品。
3. 核对每种款式都有 SKU，识别存在疑问时原有 SKU 目录得到保留。部分成功结果会列出失败图名和尝试次数；用户点击结果卡重试入口时，只预填已明确失败的主图重试请求。
