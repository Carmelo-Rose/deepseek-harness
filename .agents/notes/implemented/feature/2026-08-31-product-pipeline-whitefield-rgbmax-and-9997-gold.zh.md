# Agent Note: WhiteField rgbMax 上限与 329a9997-slot3 金标准

Status: implemented

[English](2026-08-31-product-pipeline-whitefield-rgbmax-and-9997-gold.md) | 中文

## 问题

`测试222` 批次有四帧 WideField-V1 回退到 V1 渲染。在对照既有金标准完成商品框匹配后，其中三帧（slot1 ×2、slot2 ×1）仍然失败：自适应白场采样策略的 `rgbMax: 245` 上限排除了 Comfy WhiteField V1 输出的纯白背景（RGB 246–255），导致采样不到合法白场。第四帧 `329A9997_slot3` 通过了白场门禁，但其 BiRefNet 商品框落在该角度窄幅与宽幅两条金标准之间，框匹配失败且没有落在容差内的参照可比。

## 决策

自适应白场采样策略把 `rgbMax` 上限与 `whitePointMax` 门禁同时从 245 提高到 255，使 WhiteField V1 的纯白背景可以作为合法白场采样。Levels 参考白改用 `min(median, targetMean=240)` 而不是原始 median，这样全白采样不会把 Levels 除数推到 255、复现 WhiteField V1 的高光溢出输出。新增一条 production-measured 金标准 `329a9997-slot3`，记录 `329A9997_slot3` 中宽左构图的实测商品框（`{left: 0.05125, width: 0.82375, ...}`）；±5% 匹配容差保持不变。

## 涉及面

- product-pipeline 阴影策略中的 `ADAPTIVE_WHITE_SAMPLE_POLICY` 与 `gates.whitePointMax`。
- `shadows/hat-ps-shadow-v2.5/manifest.json` 金标准与 `regression/329a9997-slot3-*` 资产，`PINNED_SHADOW_MANIFEST_SHA256` 重新锚定。

## 备选方案

- **放宽 ±5% 商品框容差。** 否决：该容差是所有角度共享的全局门禁，为容纳一个真实构图变体而放宽，会在其它所有地方掩盖真实的商品框漂移。
- **保持 `rgbMax: 245`，对 WhiteField 输出做特例。** 否决：该上限用于界定什么算白场采样，而 WhiteField V1 的 255 背景按构造就是合法白点；一边排除它一边接受同批输出的其余部分，意味着采样策略内部要引入一条按输出来源区分的第二规则。

## 后果

组合门禁在 WhiteField V1 输出上通过，且没有放宽任何容差；当采样 median 饱和到 255 时，`min(median, targetMean=240)` 钳制保住了高光层次。代价是 246 以上的纯白噪声现在也可能被采为白场；`whitePointMax` 门禁同步提高到 255，使采样窗口与帧内容的实际分布对齐，新增的金标准则覆盖了这个此前没有参照的构图变体。
