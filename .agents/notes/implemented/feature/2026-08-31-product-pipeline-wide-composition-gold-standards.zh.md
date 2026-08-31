# Agent Note: 为 slot 3 与 slot 4 增加宽构图金标准

Status: implemented

[English](2026-08-31-product-pipeline-wide-composition-gold-standards.md) | 中文

## 问题

自适应白场采样解决 `测试222` 批次的白场问题后，`329A4391_slot3` 与 `329A4493_slot4` 仍然回退到 V1 渲染：两帧的 BiRefNet 商品框都超出既有金标准的 ±5% 容差。slot 3 是比该角度所有已记录标准更宽的全幅构图，slot 4 的商品框比已记录标准更靠左、更大，两帧在白场正确的情况下都没有落在容差内的参照。

## 决策

两帧各新增一条 production-measured 金标准（`329a4391-slot3`、`329a4493-slot4`），写入 `shadows/hat-ps-shadow-v2.5/manifest.json`，商品框取自 WhiteField V1 + BiRefNet 蒙版实测值：slot 3 为 `width≈0.899`/`left≈0.05`，slot 4 为 `width≈0.64`/`left≈0.18`。±5% 全局容差不变，`PINNED_SHADOW_MANIFEST_SHA256` 随新增的 `regression/` 资产重新锚定。

## 涉及面

- `shadows/hat-ps-shadow-v2.5/manifest.json`：`goldStandards` 与 `regression/` 条目，以及 `PINNED_SHADOW_MANIFEST_SHA256`。
- `tool-product-pipeline`：`renderProductSetJobOutput` 逐帧输出 `MainRecord` 摘要，金标准回退时会点名失败帧及其实测框。

## 备选方案

- **放宽 ±5% 商品框容差。** 否决：两帧失败的原因是真实构图没有已记录的参照，而不是匹配过严；放宽全局门禁会让其它所有帧上真正漂移的商品框也被接受。
- **缩放或裁剪帧以匹配既有标准。** 否决：管线的契约是按生产帧原样渲染；为了让参照匹配而预变换输入，等于把构图差异藏进一个不可见的步骤，而不是把它记录下来。

## 后果

两个构图现在都有落在容差内的参照，走 V2 路径渲染而不是静默回退 V1；逐帧 `MainRecord` 摘要会标出每帧匹配的金标准。代价是多出两条需要锚定的回归资产与清单，且金标准集合开始按角度编码构图变体——未来 prompt 或模型改动导致构图变化时，需要重新实测新增标准，而不是修改这几条。
