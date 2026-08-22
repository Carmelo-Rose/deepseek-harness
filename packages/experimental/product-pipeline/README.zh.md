# @deepseek-ai/dsh-experimental-product-pipeline

[English](README.md) | 中文

商品套图 Host 内核（`ctx.productPipeline`）。它校验一次文件夹运行，然后抠图、WhiteField 主图与 SKU，并（后续切片落地后）经 `ctx.imageGeneration` 的付费详情槽、拼版，原子发布到 `detailRoot`。[商品套图内核 Agent Note](../../../.agents/notes/proposed/feature/2026-08-22-product-pipeline-kernel.md)负责迁移边界。本包是 experimental：正式 bundle 不得依赖它。

## 服务

| 方法 | 行为 |
|---|---|
| `run(request)` | 校验 `relativePath` 落在 `sourceRoot` 内、`workflowId` 为单一路径段、以及可选的 `onlyMain` 文件名（不是路径）。要求存在 `sourceFolder/原图`。准备抠图与白底 master、分类色组，把 WhiteField V1 800×800 主图（保留投影）和 SKU 800×800 方图（去投影、再抠、再构图）写入每次运行的 staging 目录。不发布到 `detailRoot`，也不跑付费槽或拼版。已中止的 `request.signal` 以该中止原因拒绝。与 Config `timeoutMs`（默认 3600000）合并。 |

没有 `modelPairId`，也没有 UI `folderId`。缺少 `comfyUrl` 和 `gatewayUrl` 不会导致插件 load 失败。ComfyUI 客户端（`src/comfyui.ts`）和 Toolbox `product_cutout` 客户端（`src/cutout.ts`）在首次使用时，若未配置 `comfyUrl`、`workflowsDir`、`gatewayUrl` 或 `gatewayTokenEnv` 所指环境变量，会响亮失败。它们只发送 `x-toolbox-token`，不发送 Workbench 租户头。包内工作流 JSON 在 `workflows/`（`product-main-image.json`、`product-sku-field.json`）；运行时仍读 Config `workflowsDir`，绝不使用 `process.cwd()`。

## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `sourceRoot` | 省略 | 商品源文件夹的绝对根目录。未配置时首次 `run` 响亮失败。 |
| `detailRoot` | 省略 | 已发布的主图/SKU/images 树的绝对根目录。 |
| `comfyUrl` | 省略 | ComfyUI 基础 URL。 |
| `comfyTimeoutMs` | `600000` | 单次 ComfyUI 任务预算（毫秒）。 |
| `workflowsDir` | 省略 | ComfyUI 工作流 JSON 目录。运行时读该路径，绝不使用 `process.cwd()`。 |
| `gatewayUrl` | 省略 | Toolbox 网关上 `product_cutout` 的基础 URL。 |
| `gatewayTokenEnv` | `TOOLBOX_TOKEN` | 持有 Toolbox 网关 token 的环境变量。不发送 Workbench 租户头。 |
| `templatesDir` | 省略 | 按 `workflowId` 索引的模板包目录。运行时读该路径，绝不使用 `process.cwd()`。 |
| `activeFolders` | `4` | 并发商品文件夹数；上限 4。 |
| `perFolderCutouts` | `6` | 单个文件夹内在飞抠图数；上限 6。 |
| `globalCutouts` | `12` | 跨文件夹在飞抠图数；上限 12。 |
| `timeoutMs` | `3600000` | 整轮预算（毫秒）。覆盖多张 Comfy + 抠图 + 后续付费槽。不是 Workbench 单张付费槽的 5 分钟。 |

```yaml
- id: product-pipeline
  name: '@deepseek-ai/dsh-experimental-product-pipeline'
  config:
    sourceRoot: /data/product-source
    detailRoot: /data/product-detail
    comfyUrl: !!js process.env.COMFYUI_URL
    gatewayUrl: !!js process.env.TOOLBOX_GATEWAY_URL
    gatewayTokenEnv: TOOLBOX_TOKEN
    workflowsDir: /opt/dsh/comfyui-workflows
    templatesDir: /opt/dsh/product-pipeline
```

该服务 inject `imageGeneration`。没有该服务的组合不会激活它。

## 模型体验

本 Host 内核只写商品图片文件，不注册 prompt、schema 或模型可见的会话事件。

#### KV Cache 影响

内核不贡献模型上下文；付费槽落地后是独立的 `imageGeneration` 请求，其 token 属于该厂商内核。

## 已知限制与后续工作

- **无原子发布** — `run` 把 `主图/` 和 `SKU/` 写到临时 staging 目录；`detailRoot` 要等发布切片才会用。
- **未跑 images 分支** — 付费槽和 `02/09/10/11` 拼版是后续工作；当前成功的 `run` 只做 prepare + 主图 V1 + SKU。
- **不挂正式 bundle** — experimental 隔离禁止 `dsh-base` 和 `web-app` 依赖本包；预定组合是 `examples/` overlay。
- **无主体库** — 付费槽不传 `modelPairId` 和身份参考图；不保证各槽模特一致。
- **主图仅 V1** — 标定投影 V2 不属于本内核。
