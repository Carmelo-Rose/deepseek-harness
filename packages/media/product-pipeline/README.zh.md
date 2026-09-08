---
description: "商品套图生成的主机内核：校验一次文件夹运行，然后抠图、WhiteField 主图与 SKU、经 ctx.imageGeneration 的付费详情槽、拼版，并把结果原子发布到已配置的 detail root。"
kind: "package-reference"
---

# @deepseek-ai/dsh-product-pipeline

[English](README.md) | 中文

## 概述

商品套图 Host 内核（`ctx.productPipeline`）。它校验一次文件夹运行，然后抠图、WhiteField 主图与 SKU、经 `ctx.imageGeneration` 的付费详情槽、拼版，并原子发布到 `detailRoot`。[商品套图内核 Agent Note](../../../.agents/notes/implemented/feature/2026-08-22-product-pipeline-kernel.zh.md)负责迁移边界；[Web 转正 Agent Note](../../../.agents/notes/implemented/feature/2026-09-03-product-pipeline-promotion.zh.md)记录了为什么 release bundle 通过 overlay 而非默认 roster 挂载本内核。只在已配置 ComfyUI、Toolbox 网关和商品文件系统根目录的部署中组合它。 不发布运行时不变式伴生入口；进程内调度器是实例局部的，不构成会话日志事件序列，每次运行都把暂存数据保留在该次调用内。

## 目录

- [服务](#service)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="service"></a>
## 服务

| 方法 | 行为 |
|---|---|
| `run(request)` | 校验 `relativePath` 落在 `sourceRoot` 内、`workflowId` 为单一路径段、可选的 `onlyMain` 文件名（不是路径）、可选的 `retryMain`，以及可选的 `onlySlots` 付费槽 id（`01`、`03`–`08`）。要求存在 `sourceFolder/原图` 且已配置 `detailRoot`。准备抠图与白底 master、分类色组，把 800×800 主图写入 `主图/`（先 WhiteField V1 保留投影，再按每张图解析的拍摄角度（人工/文件名、本地 prototype、Ark 视觉 `doubao-seed-2.0-lite`）独立匹配包内 `hat-ps-shadow-v2.5` 的 Slot 1–6 预设；未识别角度、合成失败写入 V1 并记录 `fallbackReason`），写出 SKU 800×800 方图（去投影、再抠、再构图），经 `ctx.imageGeneration` 跑七个付费槽（`gpt-image-2`，最多三张商品参考图，无 `modelPairId`）以及未付费的 `02/09/10/11` 页，再把 `主图/`、`SKU/`、`images/` 发布到 `detailRoot/<relativePath>/`。`onlyMain` / `retryMain` 只重跑主图；`onlySlots` 只重跑那些付费帧。同一货号的 `run` 串行；抠图走进程内调度器；WhiteField 独占 GPU。付费槽失败记入 `failedSlots`，不丢已发布的主图/SKU。已中止的 `request.signal` 以该中止原因拒绝。与 Config `timeoutMs`（默认 3600000）合并。 |
| `start(request)` | 校验请求，追加 ignorable `productPipeline/job-start`，在后台启动 `run()`，并立即返回 `{ jobId }`。供 `/product-set` 与排障调用；Web chip 不再走此路径。 |
| `cancel(request)` | 中止该 Session 所有的 live 任务，并返回是否已投递取消请求。 |
| `listCandidates(request)` | 在已配置的 `sourceRoot` 下查找直接含子目录 `原图/` 的货号（有深度上限），按相对路径排序返回，并标注 `detailRoot/<relativePath>` 是否已存在。未配置 `sourceRoot` 时响亮失败。 |

没有 `modelPairId`，也没有 UI `folderId`。缺少 `comfyUrl` 和 `gatewayUrl` 不会导致插件 load 失败。ComfyUI 客户端（`src/comfyui.ts`）和 Toolbox `product_cutout` 客户端（`src/cutout.ts`）在首次使用时，若未配置 `comfyUrl`、`gatewayUrl` 或 `gatewayTokenEnv` 所指环境变量，会响亮失败。每个网关请求都发送 `x-toolbox-token` 和 Workbench 租户头 `x-workbench-workspace-id` / `x-workbench-user-id`（`gatewayWorkspaceId` / `gatewayUserId`；网关拒绝缺少它们的请求）。包内工作流 JSON 在 `workflows/`；帽子模板包在 `templates/hat-62604171-v1/`；标定主图预设在 `shadows/hat-ps-shadow-v2.5/`（`manifest.json` 加 `regression/` PNG）。Config `workflowsDir`、`templatesDir` 和 `shadowsDir` 默认指向这些包内目录，绝不读取 `process.cwd()`。没有 `mainImageVersion` 请求字段，也没有 V1 产品开关。付费槽把每槽像素尺寸映射到 `imageGeneration` 的封闭宽高比集合，再 cover-fit 成该槽 JPEG。

<a id="config"></a>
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
| `shadowsDir` | 包内 `shadows/hat-ps-shadow-v2.5/` | 钉死的标定阴影包。运行时读该路径，绝不使用 `process.cwd()`。包缺失或哈希不匹配时在首次主图合成失败，随后每帧写入 WhiteField V1 字节并记录 `fallbackReason`。 |
| `activeFolders` | `4` | 并发商品文件夹数；上限 4。 |
| `perFolderCutouts` | `6` | 单个文件夹内在飞抠图数；上限 6。 |
| `globalCutouts` | `12` | 跨文件夹在飞抠图数；上限 12。 |
| `paidSlotConcurrency` | `8` | 在飞付费槽数；上限 8。 |
| `paidSlotsEnabled` | `true` | 是否生成付费详情槽。设为 `false` 时即使挂了 `imageGeneration` 供应商也跳过 images 分支，适合无 MONO_IMAGE 凭证的运行。 |
| `testMode` | `false` | 直接在 `detailRoot/<relativePath>/` 写入 `TEST_RESULT.txt` 并返回成功；不读取原图，也不调用 ComfyUI、`product_cutout` 或 `imageGeneration`。仅用于测试。 |
| `timeoutMs` | `3600000` | 整轮预算（毫秒）。覆盖多张 Comfy + 抠图 + 付费槽。不是 Workbench 单张付费槽的 5 分钟。 |
| `angleVisionEnabled` | `true` | 无文件名角度标注时是否调用 Ark 视觉分类。 |
| `angleVisionBaseUrl` | `https://ark.cn-beijing.volces.com/api/v3` | Ark OpenAI 兼容端点（自动追加 `/chat/completions`）。 |
| `angleVisionModel` | `doubao-seed-2.0-lite` | 主图角度视觉模型。 |
| `angleVisionApiKeyEnv` | `ARK_API_KEY` | 存放 Ark API Key 的环境变量名。 |
| `angleVisionMinConfidence` | `0.7` | 视觉置信度低于此值时保留 WhiteField V1。 |
| `angleVisionTimeoutMs` | `30000` | 单帧视觉调用超时（毫秒）。 |
| `angleReferenceRoot` | 省略 | `slot1`–`slot6` 角度参考库根目录（如 `…/测试222`）；设置后启用本地 prototype 匹配。 |
| `anglePrototypeEnabled` | `true` | 是否在 Ark 之前用参考库做 prototype 匹配。 |
| `anglePrototypeMinMargin` | `0.02` | top1 与 top2 原型余弦差距低于此值时改调 Ark。 |
| `anglePrototypeMinSimilarity` | `0.75` | top1 原型余弦相似度低于此值时改调 Ark。 |

```yaml
- id: product-pipeline
  name: '@deepseek-ai/dsh-product-pipeline'
  config:
    sourceRoot: /data/product-source
    detailRoot: /data/product-detail
    comfyUrl: !!js process.env.COMFYUI_URL
    gatewayUrl: !!js process.env.TOOLBOX_GATEWAY_URL
    gatewayTokenEnv: TOOLBOX_TOKEN
```

该服务 inject `imageGeneration`、`attachments` 和 `sessions`。缺少前两者的组合不会激活它。可选的 Web 对话 overlay 在 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml)。

<a id="model-experience"></a>
## 模型体验

本 Host 内核无模型面。[`tool-product-pipeline`](../tool-product-pipeline) Consumer 注册面向模型的 `product_set` schema。

#### KV Cache 影响

内核不贡献模型上下文；付费槽是独立的 `imageGeneration` 请求，其 token 属于该厂商内核。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- **不进默认 web-app roster，走 overlay 挂载** — `dsh-base` 和 `web-app` 不插入本内核：缺少部署相关的 `sourceRoot` / `detailRoot` / `comfyUrl` / `gatewayUrl` 时首次 `run` 会响亮失败。[Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) 会同时组合本内核与 `ui-product-pipeline`、`tool-product-pipeline`、`tool-video-to-prompt` 包。
- **后台工具是独立 Consumer** — 只有组合了 `tool-product-pipeline` 与 `jobs` / `tool-jobs` 时，长任务才进入 agent loop；`/product-set` 仍是非模型的 Remote/slash 路径。
- **无主体库** — 付费槽不传 `modelPairId` 和身份参考图；不保证各槽模特一致。
- **不装历史阴影预设** — 内核只加载 `hat-ps-shadow-v2.5`。旧包、候选加载器和 `PRODUCT_MAIN_V2_ENABLED` 留在 Workbench。
- **进程内货号/抠图调度** — 同货号串行与并发上限仍在本内核内；`ctx.jobs` 只为 tool Consumer 包装整次 run 的准入。
- **阶段耗时走结构化日志** — 每次 `run` 向 `console.info` 写一行 JSON（`kind: product-pipeline.timing`），覆盖预处理、抠图、Comfy 上传/提交/轮询（含 `queueMs`/`runMs`）/下载、白场主图与 SKU、独占锁等待/占用、发布。不进入会话事件或 `job_output`；测试可替换 sink。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

迁移边界内核 Agent Note（见概述中的链接）负责计划中的主机服务方向；改动此处描述的发布或请求语义时，请重新核对阶段计时日志行。

</details>