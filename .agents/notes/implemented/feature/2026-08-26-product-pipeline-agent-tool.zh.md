# Agent Note: Product-pipeline agent tool and chip prompt

Status: implemented

[English](2026-08-26-product-pipeline-agent-tool.md) | 中文

## Problem

[对话入口决策](2026-08-22-product-pipeline-conversation-entry.zh.md) 用 Chip 拦截 Send 并直调 Host Remote 启动商品套图。进度只落在可忽略的 `productPipeline/job-*` 事件上，模型看不到请求与结果，同一货号也无法在对话里继续追问或重试。

用户仍需要从网络盘一键选货号，但提交后必须变成普通用户消息，并由模型可见工具承接。

## Decision

`@deepseek-ai/dsh-tool-product-pipeline` 在 `ctx.productPipeline` 上注册模型侧 `product_set` 工具。工具通过 `ctx.jobs`（kind `product-set`）启动 `run()`，立即返回 `{ kind: 'background', jobId }`；非成功完成结果由 `job_output` / 通用任务完成通知收集，路径交付的成功由结果卡交付、不发通知（[成功结果卡交付](2026-11-18-product-set-success-card-delivery.zh.md)）。默认 `workflowId` 为内置帽子模板 `hat-62604171-v1`。完成文本是[详情重试与短文案决策](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.zh.md)所规定的中文短句。

Host 内核新增 Remote `listCandidates`：返回已配置的 `browseFolders`，以及这些文件夹下（未配置时在 `sourceRoot` 下）直接含 `原图/` 子目录的货号文件夹，有深度上限，按相对路径排序，并标注映射后的输出目录是否已存在。绝对网络路径不进入模型面。[浏览文件夹决策](2026-09-29-product-pipeline-browse-folders-and-flat-output.zh.md)负责目录树与输出映射。

`@deepseek-ai/dsh-ui-product-pipeline` 保留「商品套图」chip。点击后打开由 `listCandidates` 支撑的 dock 列表；点选文件夹会把商品相对路径、生成范围及详情模板写入输入框草稿，不自动发送，由操作者确认后再发。浏览器缓存列表以便再次打开时更快，并提供显式刷新。不再使用 SubmitInterceptor，也不从 chip 直调 `start` Remote。结构化过滤 dock、Job Conversation Node 注册，以及 Chip Remote 旁路从 Web 入口移除。Remote `start`/`cancel` 仍留给 headless 与排障。

[examples/web-cordis/product-pipeline.cordis.yml](../../../../examples/web-cordis/product-pipeline.cordis.yml) 与 headless overlay 同时插入内核与 tool Consumer；Web overlay 还会重新启用 Host 的 `tool-jobs`，以便 Web 预设下 `product_set` 能启动后台任务。正式 bundle 仍不依赖 experimental 图。

本笔记取代对话入口决策中「拒绝模型工具」以及 Chip 拦截 Send 的 Web 路径。该笔记里的 Remote 准入与任务事件对非 Web 调用方仍然有效。

## Alternatives considered

**继续只用 Chip 拦截 + ignorable Job Node 作为 Web 路径。** 否决：模型无法从会话历史重建或继续该工作。

**阻塞 agent turn 直到 `run()` 结束。** 否决：单次套图可运行约一小时；后台任务已覆盖这种形态。

**去掉 chip，只靠自由输入。** 否决：运营仍需要网络盘文件夹选择器与稳定提示模板。

**Web chip 仍走 Remote `start`，同时再挂 tool。** 主路径否决：双入口会在可对话轨迹旁再次产生无上下文卡片；slash/Remote 仅作次要旁路。

模板及生成范围选择遵循[详情模板决策](2026-09-11-product-detail-templates.zh.md)，草稿同时记录这些选择。

## Consequences

Web 套图工作以 `user/message` 加 `tool/call` / `tool/result`（非成功结果在完成通知后再调用一次 `job_output` — 见 [禁止轮询收集](2026-08-27-product-set-no-poll-completion.zh.md)；路径交付的成功止于结果卡，见 [成功结果卡交付](2026-11-18-product-set-success-card-delivery.zh.md)）出现，同一会话可继续用 `onlyMain` / `onlySlots` 重试。已写入 ignorable 任务事件的旧会话在本 UI 变更后不再渲染专用 Job Node。需要 agent 可调套图的组合必须同时加载 `jobs` / `tool-jobs` 与新 tool 包。大网络盘列举可能较慢；遍历有深度上限并跳过隐藏目录名。
