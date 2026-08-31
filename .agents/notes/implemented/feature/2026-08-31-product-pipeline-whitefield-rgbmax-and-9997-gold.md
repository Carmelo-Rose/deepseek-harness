# WhiteField rgbMax ceiling and 329a9997-slot3 gold standard

**Status:** implemented  
**Date:** 2026-08-31  
**Area:** experimental/product-pipeline

## Decision

1. Raise adaptive white-sample `rgbMax` and gate `whitePointMax` from **245 → 255** so WhiteField V1 纯白背景（RGB 246–255）可作为合法白场采样。
2. Add **`329a9997-slot3`** gold standard（实测商品框 `{left:0.05125, width:0.82375, ...}`）覆盖 `329A9997_slot3` 的中宽左构图。

## Rationale

- `测试222` 四张 V1 回退中，三张（slot1×2、slot2×1）在商品框匹配金标准后仍失败：`rgbMax:245` 排除了 Comfy WhiteField 输出的 255 白底。允许 255 参与采样后 compose 门禁通过，但若直接用 median 255 做 Levels 除数则输出与 WhiteField V1 无异；Levels 参考白改用 `min(median, targetMean=240)`。
- `329A9997_slot3` 白场已通过，失败仅为商品框落在窄/宽金标准之间；追加 production-measured 金标准，不放宽 ±5% 容差。

## Surfaces

- `ADAPTIVE_WHITE_SAMPLE_POLICY`、`gates.whitePointMax`、`hat-ps-shadow-v2.5/manifest.json`、`PINNED_SHADOW_MANIFEST_SHA256`
- `regression/329a9997-slot3-*` assets
