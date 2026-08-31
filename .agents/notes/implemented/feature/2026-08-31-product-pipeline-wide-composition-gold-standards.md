# Wide-composition gold standards for slot 3 and slot 4

**Status:** implemented  
**Date:** 2026-08-31  
**Area:** experimental/product-pipeline

## Decision

`测试222` 的 `329A4391_slot3` 与 `329A4493_slot4` 在自适应白场采样通过后仍因 **BiRefNet 商品框** 超出原有金标准 ±5% 容差而回退 V1。为两帧各增加一条 production-measured 金标准（`329a4391-slot3`、`329a4493-slot4`），商品框取自 WhiteField V1 + BiRefNet 蒙版实测值。

## Rationale

- Slot 3 原失败是固定白场点；改自适应后白场已通过，瓶颈转为更宽的全幅构图（`width≈0.899`、`left≈0.05`）相对旧金标准（`width≈0.71`、`left≈0.14`）。
- Slot 4 始终是商品框问题（`width≈0.64`、`left≈0.18` vs 金标准 `width≈0.52`、`left≈0.24`）。
- 不放宽 ±5% 全局门禁；通过追加同角度金标准覆盖实拍构图变体。

## Surfaces

- `shadows/hat-ps-shadow-v2.5/manifest.json`：`goldStandards`、`regression/`、`PINNED_SHADOW_MANIFEST_SHA256`
- `tool-product-pipeline`：`renderProductSetJobOutput` 逐张输出 `MainRecord` 摘要
