# @deepseek-ai/dsh-experimental-product-pipeline

[English](README.md) | 中文

商品套图 Host 内核（`ctx.productPipeline`）。它校验一次文件夹运行，然后抠图、WhiteField 主图与 SKU、经 `ctx.imageGeneration` 的付费详情槽、拼版，并原子发布到 `detailRoot`。[商品套图内核 Agent Note](../../../.agents/notes/proposed/feature/2026-08-22-product-pipeline-kernel.md)负责迁移边界。本包是 experimental：正式 bundle 不得依赖它。

## 服务

| 方法 | 行为 |
|---|---|
| `run(request)` | 校验 `relativePath` 落在 `sourceRoot` 内、`workflowId` 为单一路径段、以及可选的 `onlyMain` 文件名（不是路径）。要求存在 `sourceFolder/原图` 且已配置 `detailRoot`。准备抠图与白底 master、分类色组，写出 WhiteField V1 800×800 主图（保留投影）和 SKU 800×800 方图（去投影、再抠、再构图），经 `ctx.imageGeneration` 跑七个付费槽（`gpt-image-2`，最多三张商品参考图，无 `modelPairId`）以及未付费的 `02/09/10/11` 页，再把 `主图/`、`SKU/`、`images/` 发布到 `detailRoot/<relativePath>/`。同一货号的 `run` 串行；抠图走进程内调度器；WhiteField 独占 GPU。付费槽失败记入 `failedSlots`，不丢已发布的主图/SKU。已中止的 `request.signal` 以该中止原因拒绝。与 Config `timeoutMs`（默认 3600000）合并。 |
| `start(request)` | 校验请求，追加 ignorable `productPipeline/job-start`，在后台启动 `run()`，并立即返回 `{ jobId }`。 |
| `cancel(request)` | 中止该 Session 所有的 live 任务，并返回是否已投递取消请求。 |

没有 `modelPairId`，也没有 UI `folderId`。缺少 `comfyUrl` 和 `gatewayUrl` 不会导致插件 load 失败。ComfyUI 客户端（`src/comfyui.ts`）和 Toolbox `product_cutout` 客户端（`src/cutout.ts`）在首次使用时，若未配置 `comfyUrl`、`gatewayUrl` 或 `gatewayTokenEnv` 所指环境变量，会响亮失败。每个网关请求都发送 `x-toolbox-token` 和 Workbench 租户头 `x-workbench-workspace-id` / `x-workbench-user-id`（`gatewayWorkspaceId` / `gatewayUserId`；网关拒绝缺少它们的请求）。包内工作流 JSON 在 `workflows/`；帽子模板包在 `templates/hat-62604171-v1/`。Config `workflowsDir` 和 `templatesDir` 默认指向这些包内目录，绝不读取 `process.cwd()`。付费槽把每槽像素尺寸映射到 `imageGeneration` 的封闭宽高比集合，再 cover-fit 成该槽 JPEG。

## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `sourceRoot` | 省略 | 商品源文件夹的绝对根目录。未配置时首次 `run` 响亮失败。 |
| `detailRoot` | 省略 | 已发布的主图/SKU/images 树的绝对根目录。未配置时首次 `run` 响亮失败。 |
| `comfyUrl` | 省略 | ComfyUI 基础 URL。 |
| `comfyTimeoutMs` | `600000` | 单次 ComfyUI 任务预算（毫秒）。 |
| `workflowsDir` | 包内 `workflows/` | ComfyUI 工作流 JSON 目录。运行时读该路径，绝不使用 `process.cwd()`。 |
| `gatewayUrl` | 省略 | Toolbox 网关上 `product_cutout` 的基础 URL。 |
| `gatewayTokenEnv` | `TOOLBOX_TOKEN` | 持有 Toolbox 网关 token 的环境变量。 |
| `gatewayWorkspaceId` | `deepseek-harness` | 每个网关请求随 `x-workbench-workspace-id` 发送的租户 id。 |
| `gatewayUserId` | `product-pipeline` | 每个网关请求随 `x-workbench-user-id` 发送的租户 id。 |
| `templatesDir` | 包内 `templates/` | 按 `workflowId` 索引的模板包目录。运行时读该路径，绝不使用 `process.cwd()`。 |
| `activeFolders` | `4` | 并发商品文件夹数；上限 4。 |
| `perFolderCutouts` | `6` | 单个文件夹内在飞抠图数；上限 6。 |
| `globalCutouts` | `12` | 跨文件夹在飞抠图数；上限 12。 |
| `paidSlotConcurrency` | `8` | 在飞付费槽数；上限 8。 |
| `paidSlotsEnabled` | `true` | 是否生成付费详情槽。设为 `false` 时即使挂了 `imageGeneration` 供应商也跳过 images 分支，适合无 MONO_IMAGE 凭证的运行。 |
| `timeoutMs` | `3600000` | 整轮预算（毫秒）。覆盖多张 Comfy + 抠图 + 付费槽。不是 Workbench 单张付费槽的 5 分钟。 |

```yaml
- id: product-pipeline
  name: '@deepseek-ai/dsh-experimental-product-pipeline'
  config:
    sourceRoot: /data/product-source
    detailRoot: /data/product-detail
    comfyUrl: !!js process.env.COMFYUI_URL
    gatewayUrl: !!js process.env.TOOLBOX_GATEWAY_URL
    gatewayTokenEnv: TOOLBOX_TOKEN
```

该服务 inject `imageGeneration`、`attachments` 和 `sessions`。缺少前两者的组合不会激活它。headless overlay 在 [examples/headless-agent/product-pipeline.cordis.yml](../../../examples/headless-agent/product-pipeline.cordis.yml)；可选的 Web 对话 overlay 在 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml)。

## 模型体验

无。本 Host 内核不注册 prompt、schema 或模型可见事件。

#### KV Cache 影响

内核不贡献模型上下文；付费槽是独立的 `imageGeneration` 请求，其 token 属于该厂商内核。

## 已知限制与后续工作

- **不挂正式 bundle** — experimental 隔离禁止 `dsh-base` 和 `web-app` 依赖本包。唯一对话入口是 [Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml)，它也组合实验性 UI 包。
- **不是模型工具** — 这类长任务始终不进 agent loop；chip、发送拦截和 `/product-set` 共用同一个后台任务启动器。
- **无主体库** — 付费槽不传 `modelPairId` 和身份参考图；不保证各槽模特一致。
- **主图仅 V1** — 标定投影 V2 不属于本内核。
- **无 `ctx.jobs`** — 队列只在进程内（同货号串行加并发上限）。
