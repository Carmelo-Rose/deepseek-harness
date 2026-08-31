# Agent Note: 商品套图逐帧 V2.5 阴影角度解析

Status: implemented

[English](2026-08-28-product-pipeline-per-frame-v25-shadow.md) | 中文

## Problem

V2.5 标定阴影此前要求一个色款恰好提供六张主图，并按 `index + 1` 映射槽位。运营素材通常以非标准张数（1、4、7、…）出现，可用图集因此无法进入 V2.5。`humanAngleLabel` 描述的是预设而非真实拍摄角度；投影到错误槽位比继续使用 WhiteField V1 更差。

## Decision

标定阴影的角度解析改为逐帧进行：人工覆盖 > 文件名 token > 视觉识别（stub）。色款张数不再是 V2.5 的准入条件。

- **Slot 5/6**：manifest 尚无 slot 5/6 预设、金标准与回归资产。解析到 slot 5/6 的分配保持 V1，**不写** `fallbackReason`（`silentV1`）；资产就绪后再补预设与回退文案。参见 `isPendingShadowAngleSlot()` 与 `buildCalibratedShadowAssignments()`。
- **文件名解析**：`parseAngleFromFilename()` 为暂定规则，带 `TODO(product-pipeline): 文件名/人工角度标注规范待业务确认`。支持 manifest 四类中文角度标签与 `_slotN` / `_angle-N` / `_aN` token。
- **视觉识别**：当 `angleVisionEnabled` 为 true 且设置了 `ARK_API_KEY`（或 `angleVisionApiKeyEnv`）时，`resolveProductAngleAsync()` 调用 Ark `chat/completions`，默认模型 `doubao-seed-2.0-lite`。低置信度或未映射角度保持 WhiteField V1。
- **MainRecord** 新增 `angleSource`、`detectedAngleLabel` 与 `angleConfidence`，供 UI 与人工复核。

## Alternatives considered

**保留六张等量图集的色款门槛与 `index + 1` 映射。** 否决：1/4/7 张等非标准张数的运营素材仍被挡住，且 `humanAngleLabel` 是预设说明，不是真实拍摄角度。

**把 `humanAngleLabel` 当作分配的权威依据。** 否决：预设标签描述的是预期槽位而非实际拍摄角度；错误槽位的投影比现有 V1 分配更差。

## Consequences

非标准张数的色款不再被排除在 V2.5 之外。未映射角度降级到 V1 并写 `fallbackReason`（silent V1 槽位除外），视觉分类通过环境配置按需开启，角度溯源字段让分配在 UI 上可复核。