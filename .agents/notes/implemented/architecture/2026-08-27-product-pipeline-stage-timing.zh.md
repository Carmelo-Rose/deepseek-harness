# Agent Note: 商品套图阶段耗时日志

Status: implemented

[English](2026-08-27-product-pipeline-stage-timing.md) | 中文

## 问题

同一货号在 Harness 上跑商品套图约 41 分钟，Workbench 含 7 个付费槽约 10 分钟。Host / 会话日志只有开始、运行中、完成，无法拆开白场上传、Comfy 排队、推理、抠图和独占锁等待。

## 决策

每个阶段向 `console.info` 写一行结构化 JSON（`kind: product-pipeline.timing`），覆盖预处理、抠图、Comfy 上传/提交/轮询/下载、白场主图与 SKU、独占等待/占用、付费图、发布以及整次 `run`。Comfy 轮询行带 `queueMs`（进入 history 前）与 `runMs`（至完成）。耗时不进入会话事件或 `job_output`。测试通过 `setPipelineTimingSink` 替换 sink。

`packages/experimental/product-pipeline/scripts/time-product-set.ts` 可对真实 Comfy/Toolbox 直接调用 `run()` 并打印阶段汇总。

## 备选方案

**把阶段写入作业结果 / Remote。** 延后；运维已读 Host stdout，改完成载荷需要单独的模型面约定。

**每阶段写会话事件。** 本轮否决：量大、进度卡片旁噪声高，且模型无需重建毫秒拆分。

## 后果

慢跑可归因到抠图、Comfy 轮询或独占等待，无需再临时埋点。若 Comfy 仅在完成时写入 history，则 `runMs` 为 `0`、`queueMs` 吞掉整段轮询窗口——仍足以把单帧白场成本与 Workbench 对比。
