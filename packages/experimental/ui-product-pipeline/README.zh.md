# @deepseek-ai/dsh-experimental-ui-product-pipeline

[English](README.md) | 中文

面向 `@deepseek-ai/dsh-experimental-product-pipeline` 的 experimental 浏览器对话入口。它挂载内核生成的 `./remote` contribution，保留「商品套图」chip，并通过 Remote `listCandidates` 打开网络盘货号列表。点选文件夹后会提交普通用户消息 `请制作商品套图：{relativePath}`，供 agent 调用 `product_set`。

只能通过 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml) 组合：

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

点击「商品套图」，选择含 `原图/` 的货号后，输入区会自动提交该提示。进度与结果来自模型可见的 `product_set` 工具与 `job_output`，不再使用专用 Job Conversation Node。Host 上仍保留 `/product-set` 供 headless 排障。

## Model Experience

本 UI 包无模型面。chip 只产生用户消息；模型 schema 与结果由 `@deepseek-ai/dsh-experimental-tool-product-pipeline` 提供。

#### KV Cache effect

无直接效果。提交的用户消息与其他人工回合一样进入下一次模型请求。

## Known Limitations and Deferred Work

- **仅 overlay** — 本包为 experimental，不在 `dsh-web-app` 与 `dsh-api-remotes` 中。
- **候选列举深度** — `listCandidates` 在 `sourceRoot` 下有界遍历并跳过隐藏目录名；过深树可能遗漏货号。
- **无高级过滤 UI** — `onlyMain` / `onlySlots` 重试通过后续对话让 agent 调工具完成，不再提供结构化 dock。
