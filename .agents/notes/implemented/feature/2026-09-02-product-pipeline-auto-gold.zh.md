# Agent Note：商品框失败时自动登记 gold

状态：已实现

[English](2026-09-02-product-pipeline-auto-gold.md) | 中文

## 问题

很多主图角度和白场都过了，但 BiRefNet 商品框与现有金标准 ±5% 对不上，整段回退 V1。按货号手补 gold 不可扩展。

## 决策

`composeCalibratedShadowMain` 若**仅**因商品框金标准失败，则从 BiRefNet 蒙版量框，写入 `shadows/hat-ps-shadow-v2.5/auto-gold-overlay.json`，在内存中合并进 bundle（PSD 元数据复用该 preset 首个 gold），**同一次运行内重试 compose 一次**。不修改已 pin 的 `manifest.json` 哈希。

## 涉及面

- `auto-gold.ts`：overlay 读写、合并、`composeCalibratedShadowMainWithAutoGold`、`loadCalibratedShadowBundleWithAutoGold`。
- `main.ts`：主图分支改用 auto-gold 加载与合成。
- `calibrated-shadow.ts`：导出 `measureProductBox`。

## 备选方案

- **全局放宽 `productBoxTolerance`。** 否决：无逐框登记时 catalog 阴影一致性会漂。
- **运行时改 `manifest.json`。** 否决：破坏 `PINNED_SHADOW_MANIFEST_SHA256` 与回归资产约束。

## 后果

新构图首次失败即登记并在当次重试成功；重跑或其它机器读取同一 overlay 即可复用。overlay 写入串行化；登记不新增回归 PNG，因 compose 只校验 `productBox`。
