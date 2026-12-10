---
kind: upgrade-guide
description: "Image2 下架 GPT Image 2 和 GPT Image 2.6 Flare，需替换角色中的显式授权。"
---

# 迁移原 GPT Image 2 和 2.6 Flare 的 Image2 角色权限

[English](guide.md) | 中文

## 变更

Image2 恢复 GPT Image 2.5 标准档和 2.5 Sunburst。复用 GPT Image 2 设置时，标准档改用 2.5 标准档，高清档改用同尺寸和同背景的 2.5 Sunburst。「透明底图」模板使用 2.5 Sunburst 高清 4K。GPT Image 2.6 Flare 设置改用同尺寸的 2.6 Sunburst。历史记录保留原模型，已取得任务 ID 的任务继续按原路由收取结果。

## 迁移

1. 更新手动维护的 `entitlement-policy` overlay。将 `allow.image2.model` 中的 `gpt-image-2` 换为标准出图用的 `gpt-image-2.5`，或给高清和透明出图授予 `gpt-image-2.5-sunburst` 和 `4K`。将 `gpt-image-2.6-flare` 换为 `gpt-image-2.6-sunburst`。在 `allow.image2.referenceModel` 中用 `gpt-image-2.5` 替换 `gpt-image-2`。
2. 按需将显式 `dailyLimits` 迁移到替代型号。若同时授予两个 2.5 型号，按角色需要分配额度。重新打开 Image2 确认可用型号。使用透明图时，确认模板选中 GPT Image 2.5 Sunburst 高清 4K。
