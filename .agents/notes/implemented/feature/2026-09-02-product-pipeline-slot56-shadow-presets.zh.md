# Agent Note：批准 hat-ps-shadow-v2.5 的 Slot 5/6

状态：已实现

[English](2026-09-02-product-pipeline-slot56-shadow-presets.md) | 中文

## 问题

Slot 5/6 在角度解析中长期预留（`isPendingShadowAngleSlot`），Ark 视觉把右侧斜视映射为 `null`。下载清单引用的 JPG（`*_slot1` → slot 5、`*_slot2` → slot 6）需要已批准的预设、金标准与回归 PNG，让校准合成取代无声的 WhiteField V1。

## 决策

- `APPROVED_SHADOW_ANGLE_SLOTS` 与参考库/视觉词汇表覆盖 Slot 1–6；移除 `isPendingShadowAngleSlot` / `silentV1` 预留路径。
- `manifest.json` 新增 `hat-angle-slot-5` / `hat-angle-slot-6` 自适应预设（ROI 镜像 Slot 1/2：y=480 h=320 与 y=277 h=569）。
- 每个 Slot 四条 BiRefNet 实测金标准，来自本地 JPG 图版；PSD 路径复用 Slot 1/2 模板（`329a8208` / `329a8209`）。
- `classifyProductAngleSlot56Vision` 以二分类器裁决 5/6 分歧；主分类器对右侧斜视输出 Slot 5/6 而非 `null`。
- 参考语料：`PRODUCT_ANGLE_REFERENCE_ROOT/slot5` 与 `slot6`（各四张 JPG）。

## 备选方案

- **继续保留无声 V1 预留路径，等更多预设资产到位。** 否决：下载清单已引用 Slot 5/6 的 JPG，且无声 V1 不写 `fallbackReason`，合成缺口无法被发现。

## 后果

右侧斜视帧在全部六个 Slot 上走校准合成，不再无声保留 WhiteField V1。包内新增每 Slot 四条金标准与一张回归 PNG；配置视觉时，5/6 prototype 分歧增加一次二分类 Ark 调用。

## 测试

`export-slot56-gold-regression.ts` + `patch-manifest-slot56.ts` 生成回归哈希与商品框；`calibrated-shadow.spec.ts` 用 `hat-angle-slot-5` 重放 Slot 5 回归输入；`angle-resolve.spec.ts` 把 `右侧主图斜视角` / `_slot6` 文件名记号解析为 Slot 5/6。
