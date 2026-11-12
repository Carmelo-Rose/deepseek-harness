---
kind: upgrade-guide
description: "product-pipeline 内核不再注册 `/product-set` 输入指令；启动改走 chip 或普通消息。"
---

# `/product-set` 输入指令已移除

[English](guide.md) | 中文

## 变更

在 v0.2.1-alpha.1 中，只要组合挂载了 commands 服务，`@deepseek-ai/dsh-product-pipeline` 就会通过输入框的指令注册表登记 `/product-set <relativePath> [workflowId]`——包括 [Web overlay](../../../../examples/web-cordis/product-pipeline.cordis.yml) 与 headless overlay。输入该指令即可启动任务并返回「商品套图已开始生成；完成后可在聊天记录中打开输出文件夹。」；省略 `workflowId` 时使用内置帽子模板。

下一版本不再注册任何指令。从对话启动任务改走**商品套图** chip：它写入的用户消息由 [`product_set`](../../../../packages/media/tool-product-pipeline/README.zh.md) 工具转成后台任务；非 Web 调用方则使用 Remote `start`/`cancel`（[内核 README](../../../../packages/media/product-pipeline/README.zh.md)）。

## 迁移

1. 在输入框打开**商品套图** chip，选好货号与生成范围后发送；agent 会调用 `product_set`，流程不变。输入 `/product-set 123` 不再有任何效果。
2. 没有 chip 时，或在脚本里，发送普通消息 `请制作商品套图：123`，或调用 `productPipeline` namespace 的 `@Remote('start')`，传入 `relativePath` 和可选的 `workflowId`；`cancel` 仍可中止 live 任务。
3. 确认：输入框指令菜单不再出现 `product-set`，而 chip 或消息启动的任务仍以原来的完成文案加成品目录（或 ZIP 下载链接）结束。