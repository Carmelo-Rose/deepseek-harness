# Agent Note: Prototype angle matching before Ark vision

Status: implemented

[English](2026-09-01-product-pipeline-prototype-angle-matching.md) | 中文

## 问题

无 `_slot` 标注的 `原图` 需要分到 slot 1–4 才能走 `hat-ps-shadow-v2.5`。单靠 Ark 视觉会把近正面的斜拍图（slot 1 vs slot 2）高置信度分错，且 `doubao-seed-evolving` 经常超时。NAS 上 `测试222/slot1` … `slot4` 已有标注参考库。

## 决策

新增本地 prototype 匹配（`angle-prototype.ts`）：用 sharp 提取几何与色格指纹，从 `angleReferenceRoot` 建各 slot 质心；余弦 top1 分数与 top1−top2 差距达标则直接定角。slot 1/2 在全局 `0.02` margin 内打平时改用 `0.0001` 的放宽门槛。`resolveProductAngleAsync` 顺序为人工 → 文件名 → prototype → slot 1/2 二分类 Ark → 四分类 Ark。slot 3 正面大图在预设 ROI 内白场采样失败时，改从画面上方带宽采样后再合成。

## 涉及面

- `angle-reference.ts`、`angle-prototype.ts`、`angle-resolve.ts`、`main.ts`、`pipeline.ts`、`index.ts`：运行时瀑布与 cordis 配置（`angleReferenceRoot`、`anglePrototype*`）。
- `scripts/benchmark-angle-classification.ts`：在参考库上测准确率，或 `--eval <货号>` 对比带 `_slot` 文件名的 stem；可加 `--ark`。
- `.env` / `examples/web-cordis/product-pipeline.cordis.yml`：`PRODUCT_ANGLE_REFERENCE_ROOT` 指向 NAS 样本库；`测试222` 仅作 reference，不作为可发布货号。

## 否决方案

- **只靠加强 Ark prompt。** 否决为主路径：slot 1/2 仍会高置信度混淆，evolving 仍易超时。
- **进程内嵌 DINOv2。** 延后：依赖重；先在现有语料上用 sharp prototype 建立可测基线。

## 后果

运营仍不必加 `_slot`。首次 `run` 会从 NAS 加载并缓存质心（约 150 张）。调节 `anglePrototypeMinMargin` / `anglePrototypeMinSimilarity` 在误分与 Ark 调用次数之间取舍。后续可用 DINOv2 或 Ark few-shot 替换指纹提取器，瀑布接口不变。
