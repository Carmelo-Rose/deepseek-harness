---
kind: upgrade-guide
description: "Image2 下架 GPT Image 2.5 和 2.5 Sunburst，角色权限需同步迁移到替代型号。"
---

# 迁移原 GPT Image 2.5 的 Image2 角色权限

[English](guide.md) | 中文

## 变更

Image2 用 GPT Image 2.6 1K 替代 GPT Image 2.5。旧 2.5 Sunburst 的不透明设置转换为同尺寸的 2.6 Sunburst。「透明底图」模板和旧 2.5 Sunburst 的透明设置使用 GPT Image 2 高清 4K。历史记录保留原模型，已取得任务 ID 的任务继续按原路由收取结果。

## 迁移

1. 更新手动维护的 `entitlement-policy` overlay。在 `allow.image2.model` 中将 `gpt-image-2.5` 换为 `gpt-image-2.6`，并给显式配置的 `allow.image2.hdSize` 清单加入 `1K`。替代型号尚无限额时，迁移 `dailyLimits.image2.model` 中的对应额度。
2. 在主模型清单中将 `gpt-image-2.5-sunburst` 换为 `gpt-image-2.6-sunburst`，并按需迁移限额。给需要「透明底图」模板的角色授予 `gpt-image-2` 和 `4K` 权限。需要保留原 2.5 对照能力的角色，在 `image2.referenceModel` 中改用 `gpt-image-2.6` 并授予 1K。
3. 更新角色后重新打开 Image2，确认可用型号和尺寸。对于需要透明图的角色，打开「透明底图」模板，确认选中 GPT Image 2 高清 4K。
