# @deepseek-ai/dsh-experimental-ui-product-pipeline

[English](README.md) | 中文

面向 `@deepseek-ai/dsh-experimental-product-pipeline` 的 experimental 浏览器对话入口。它直接挂载内核生成的 `./remote` contribution，提供「商品套图」chip 和可手填 `relativePath`、`workflowId`、可选 `onlyMain` / `onlySlots` 与 `retryMain` 的 dock，并把 `productPipeline/job-start` 与 `productPipeline/job-end` 渲染为一个对话 Job Node。

只能通过 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml) 组合：

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

点击「商品套图」，填写商品路径，再点「开始」或发送消息。模板字段可留空，会默认使用内置帽子模板 `hat-62604171-v1`。模式开启时允许空消息。`/product-set <relativePath> [workflowId]` 会启动相同的 Host 任务。

## 模型体验

无。此浏览器对话入口只把人工请求路由到 Host Remote，并渲染 ignorable 任务事件。

#### KV Cache 影响

无影响。chip 在模型 turn 之前拦截人工提交，并直接调用后台 Remote。

## 已知限制与后续工作

- **仅 overlay** — 本包是 experimental，不在 `dsh-web-app` 与 `dsh-api-remotes` 中。
- **手填文件夹参数** — 只接受相对于 source root 的路径和 workflow id；没有目录选择器，也不接聊天附件。
- **仅展示终态** — Job Node 只折叠 start/end；内核没有 checkpoint API，无法显示阶段级进度。
- **没有主体选择与持久任务队列** — 可选筛选是 `onlyMain`、`retryMain` 和 `onlySlots`；取消只针对进程内的 live 工作。
