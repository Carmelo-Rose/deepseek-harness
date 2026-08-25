# @deepseek-ai/dsh-experimental-ui-product-pipeline

[English](README.md) | 中文

面向 `@deepseek-ai/dsh-experimental-product-pipeline` 的 experimental 浏览器对话入口。它直接挂载内核生成的 `./remote` contribution，提供「商品套图」chip，以及包含 `relativePath`、可选模板和高级 `onlyMain` / `onlySlots` / `retryMain` 控件的结构化面板，并把 `productPipeline/job-start` 与 `productPipeline/job-end` 渲染为带输出目录操作的对话 Job Node。

只能通过 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml) 组合：

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

点击「商品套图」，填写商品路径，再点「开始生成商品套图」或发送消息。模板字段可留空，会默认使用内置帽子模板 `hat-62604171-v1`；高级重跑字段默认折叠，需要时再展开。模式开启时允许空消息。终态 Job Node 会展示状态、请求摘要和已发布的输出目录。页面通过 loopback 连接到报告 `canOpenPath` 的 Host 时，「打开输出文件夹」会把该目录交给本机打开器；其他会话只保留「复制输出路径」，不会展示无法执行的打开按钮。`/product-set <relativePath> [workflowId]` 会启动相同的 Host 任务。

## 模型体验

无。此浏览器对话入口只把人工请求路由到 Host Remote，并渲染 ignorable 任务事件。

#### KV Cache 影响

无影响。chip 在模型 turn 之前拦截人工提交，并直接调用后台 Remote。

## 已知限制与后续工作

- **仅 overlay** — 本包是 experimental，不在 `dsh-web-app` 与 `dsh-api-remotes` 中。
- **相对 source root 输入** — 只接受相对于 source root 的路径和可选 workflow id；没有目录选择器，也不接聊天附件。
- **仅展示终态** — Job Node 只折叠 start/end；内核没有 checkpoint API，无法显示阶段级进度。输出目录操作仅在本地 Host 能打开原生路径时可用。
- **没有主体选择与持久任务队列** — 可选筛选是 `onlyMain`、`retryMain` 和 `onlySlots`；取消只针对进程内的 live 工作。
