# Per-frame V2.5 shadow angle resolution

**Status:** implemented  
**Date:** 2026-08-28  
**Area:** experimental/product-pipeline

## Decision

主图 V2.5 标定阴影从「同色款恰好六张、按排序 index+1 映射 slot」改为逐帧角度解析：人工覆盖 > 文件名 token > 视觉识别（stub）。色款张数不再是 V2.5 准入条件。

## Rationale

- 运营素材常为 1、4、7 张等非标准张数；全组六张门槛导致可用图也无法进入 V2.5。
- `humanAngleLabel` 是预设说明，不能代替真实拍摄角度。
- 错误 slot 的投影比保留 WhiteField V1 更差；未映射角度统一 V1 + `fallbackReason`。

## Slot 5/6

manifest 尚无 slot 5/6 预设、金标准与回归资产。解析到 slot 5/6 时保留 V1，**不写 `fallbackReason`**（`silentV1`）；资产就绪后再补预设与回退文案。见 `isPendingShadowAngleSlot()` 与 `buildCalibratedShadowAssignments()` 内注释。

## Filename parser

`parseAngleFromFilename()` 为暂定规则，文件内带 `TODO(product-pipeline): 文件名/人工角度标注规范待业务确认`。支持 manifest 四类中文标签与 `_slotN` / `_angle-N` / `_aN` token。

## Vision

`resolveProductAngleAsync()` calls Ark `chat/completions` when `angleVisionEnabled` is true and `ARK_API_KEY` (or `angleVisionApiKeyEnv`) is set. Default model: `doubao-seed-2.0-lite`. Low confidence or unmapped angles keep WhiteField V1.

## MainRecord

新增 `angleSource`、`detectedAngleLabel`、`angleConfidence`，便于 UI 与人工复核。
