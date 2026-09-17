# Agent Note: 商品套图完成后通知再收集，禁止模型轮询

Status: implemented

[English](2026-08-27-product-set-no-poll-completion.md) | 中文

## 问题

`product_set` 已立即返回后台 job id，`tool-jobs` 也会在完成时唤醒 owner。但工具描述只写「用 `job_output` 读取」，模型会在流水线运行中忙轮询，对话里堆满「还在跑」的回合。

## 决策

沿用现有 jobs 路径：启动 → 会话内完成通知 → 一次 `job_output`。收紧 `product_set` 描述与启动确认文案：模型确认启动后收手，不轮询、不用 `wait:true`，收到通知后再收集一次。后续的[详情重试与短文案决策](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.zh.md)再次收紧该描述，并接管完成文案。不以 Image2 式「模型看不见终点」的 Job Conversation Node 作为主路径；那样会挡住同会话 `onlyMain` / `onlySlots` 追问所需的终态摘要。

## 备选方案

**仅用 Image2 ignorable 进度卡。** 否决：与 [agent-tool 决策](2026-08-26-product-pipeline-agent-tool.zh.md) 冲突，模型必须看见完成结果才能续聊重试。

**在 product-set 运行中硬拦截 `job_output`。** 延后：本轮靠文案 + 既有 `tool:jobs`「勿忙轮询」系统提示即可；硬门禁需要跨工具归属规则。

**阶段进度 Conversation Node + jobs。** 延后为人机 UX；诊断已有 Host `product-pipeline.timing` 日志，不必进模型上下文。

## 后果

新会话应在启动确认后停下，直到完成通知。模型仍可能忽略文案；没有硬防轮询锁。带阶段的 UI 仍是可选后续工作。
