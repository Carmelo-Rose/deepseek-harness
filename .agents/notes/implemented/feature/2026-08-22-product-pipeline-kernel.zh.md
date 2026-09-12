# Agent Note: 商品套图内核

Status: implemented

[English](2026-08-22-product-pipeline-kernel.md) | 中文

## 问题

Workbench 已经在跑商品套图流水线：抠图、分类、生成 WhiteField 主图与 SKU 图、付费详情槽、拼版，并发布到详情页目录树。编排跑在 Next.js 进程里，带着租户头、SQLite `mono_jobs`、UI `folderId`，以及依赖 `process.cwd()` 的资源路径。

dsh 需要同一套算法，但是 Host 内核，好让后续 Remote 或工具只调一个服务。把 Workbench 模块拷进 `dsh-base` 或 `web-app`，会把一个 GPU 厂商工作流放进 release bundle 的默认 roster；做成 `defineTool` 插件，又会把一次 GPU 批处理伪装成模型工具。

[Image2 决策](2026-08-21-generate-image-and-image2-mode.zh.md)把商品套图列在 Image2 范围之外。那一行约束的是 Image2，不是禁止另做内核。

## 决策

`packages/media/product-pipeline` 下的 `@deepseek-ai/dsh-product-pipeline` default-export 名为 `ProductPipeline` 的 Cordis `Service`，挂在 `ctx.productPipeline` 上，服务形态跟随 `dsh-image-generation`（缺厂商时 load 成功，真正用到厂商时才响亮失败）。它最初以私有包 `@deepseek-ai/dsh-experimental-product-pipeline` 交付；[Web 转正 Agent Note](2026-09-03-product-pipeline-promotion.zh.md)记录了它迁入 release `media` 分组、并通过 product-pipeline overlay 而非默认 `web-app` roster 挂载的决策。

调用方使用 `ctx.productPipeline.run({ relativePath, workflowId, range?, signal, onlyMain?, retryMain?, onlySlots? })`。`range`（`main-sku` | `images` | `all`）把运行收窄到这些交付物，并与它会否定的重试字段互斥；省略即保持旧行为。输入是 `sourceRoot` 加上必须解析在该根目录内的相对路径。没有 UI `folderId`，也没有 `modelPairId`。付费槽走 `ctx.imageGeneration`，模型 `gpt-image-2`，最多三张商品参考图，不使用主体库身份参考图。

内核抽取 Workbench 算法并重写 I/O。不拷贝 Next.js `@/` 导入、租户上下文或 SQLite 任务行。HTTP 客户端只打已有的 ComfyUI 与 Toolbox `product_cutout` 部署；本包不迁 AILAB Python，也不迁 WhiteField 节点源码。Config 包含 `comfyUrl`、`comfyTimeoutMs`、`workflowsDir`、`gatewayUrl`、`gatewayTokenEnv`、`templatesDir`、`shadowsDir`、`sourceRoot`、`detailRoot`、并发上限和 `timeoutMs`。运行时读这些路径，不使用 `process.cwd()`。

队列留在进程内：同货号串行，抠图与白场有并发上限。`ctx.jobs` 只为 tool Consumer 包装整次 run 的准入。主图用算法 `calibrated-shadow-v2` 和钉死的预设 `hat-ps-shadow-v2.5`（schema v3，slot 1/4 自适应白场，slot 2/3 固定白点）。slot 5/6 与合成失败把 WhiteField V1 字节写入 `主图/` 并记录 `fallbackReason`。历史预设 v2.1–v2.4、候选加载器和 `PRODUCT_MAIN_V2_ENABLED` 不进本包。

## Host 内核

`inject` 包含 `imageGeneration` 和 `attachments`。`run` 先校验请求、要求存在 `原图/` 和 `detailRoot`，再做 prepare/分类/标定主图、SKU 方图、付费槽与拼版，并原子发布到 `detailRoot`。非法 `relativePath`、逃出根目录、空白 `workflowId`、带路径的 `onlyMain`、以及非法 `onlySlots` 在厂商 HTTP 之前失败。缺少 `comfyUrl` / `gatewayUrl` 不得导致插件 load 失败。整轮 `timeoutMs` 默认 3600000，并与 `request.signal` 合并。Config 默认指向包内 `workflows/`、`templates/` 和 `shadows/hat-ps-shadow-v2.5/`。

主图固定先做 WhiteField V1（`whitefield-v1`，保留投影，800×800），再在色组能分到批准 slot 时二次 `product_cutout` 并做原生合成。对话发布目录始终是 `主图/`，包括标定成功的帧。SKU 先去投影，再抠再构图。付费槽失败记入 result，不得丢掉已经发布的主图或 SKU。拼版 `02` / `09` / `10` / `11` 使用 sharp 以及拷入包内的 hat 模板包。同一货号的 `run` 串行；抠图走进程内调度器；WhiteField 独占 GPU。

## 迁移边界

不进本包：Workbench Launcher/Card/试用页、主体库、`product-model-pairs`、Mono SQLite、chat 旁路、gateway Python、WhiteField 自定义节点、租户请求头。

内核通过 [`examples/web-cordis/product-pipeline.cordis.yml`](../../../../examples/web-cordis/product-pipeline.cordis.yml) overlay 挂载，不改 `dsh-base` 或 `packages/bundle/web-app`。

## 备选方案

**把 Workbench 文件拷进正式 media 或 web-app 包。** 否决：原始 GPU 厂商代码和磁盘上的中文目录约定不得进入 release bundle 的默认 roster，Next.js I/O 也不属于 Host。内核改为以 Host 适配的 I/O 重新实现算法，且它虽落在 release 分组仍不进默认 roster。

**从 `.agents/templates/dsh-tool-plugin` 脚手架。** 否决：该模板是 `defineTool`。本工作是 Host 内核；模型工具是独立 Consumer（[`tool-product-pipeline`](../../../../packages/media/tool-product-pipeline/README.zh.md)）。

**第一期就经 `ctx.jobs` 和 SQLite `mono_jobs` 驱动流水线。** 否决：进程内调度器已经表达同货号串行和并发上限；持久任务是第二个消费方，不是前置条件。

**继续 `runImages = false`，或要求 `modelPairId`。** 否决：dsh 在没有 Workbench 主体库实验的情况下打开 images 分支；未付费拼版页仍要跑，付费槽不带身份参考图。

由模板定义的页集和可恢复发布遵循[详情模板决策](2026-09-11-product-detail-templates.zh.md)。

## 影响

服务包 default-export `ProductPipeline`，校验 `run` 请求，fiber dispose 后注销。包测试覆盖 Config schema、HMR/dispose、带说明的空 invariant 配套、mock HTTP 下的 ComfyUI 与抠图客户端、prepare/分类加主图与 SKU WhiteField、付费槽加拼版、原子发布、进程内调度器，以及一个 REAL-composition Loader 测试。overlay 把内核与 `ui-product-pipeline`、`tool-product-pipeline` 组合；默认 `web-app` roster 不插入它。

厂商 HTTP 与 WhiteField 节点版本仍在本仓库之外；节点静默不匹配会在 ComfyUI 失败，而不是在 load 失败。没有主体库就打开 images，付费槽之间模特可能不一致；v1 接受这一点。付费槽失败却已发布主图和 SKU 时，期望全有或全无的 Remote 会看到部分成功。
