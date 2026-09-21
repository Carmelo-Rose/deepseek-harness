---
description: "商品套图生成的主机内核：校验一次文件夹运行，然后抠图、WhiteField 主图与 SKU、经 ctx.imageGeneration 的付费详情槽、拼版，并把结果原子发布到已配置的 detail root。"
kind: "package-reference"
---

# @deepseek-ai/dsh-product-pipeline

[English](README.md) | 中文

## 概述


商品套图生成的 Host 内核：给它一个商品文件夹，它会校验这次运行，产出抠图、WhiteField 主图与 SKU、经 `ctx.imageGeneration` 的付费详情槽，完成拼版并原子发布到 `detailRoot`。只在已配置 ComfyUI、Toolbox 网关与商品文件系统根目录的部署中组合它。release bundle 通过 product-pipeline overlay 而非默认 roster 挂载本内核——[Web 转正 Agent Note](../../../.agents/notes/implemented/feature/2026-09-03-product-pipeline-promotion.zh.md)记录了原因。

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
| `run(request)` | 校验商品路径，按 `range` 生成 `main-sku`、`images` 或 `all`；省略时保留原有重试选择规则。主图与 SKU 沿用标定投影和 WhiteField 工作流。`workflowId` 选择详情模板，`onlySlots` 重试其中的付费页。同一次 run 内每页连续尝试三次，仍失败才记入失败列表。调用者信号与配置的超时共同限制运行。 |
| `start(request)` | 校验请求，追加 ignorable `productPipeline/job-start`，在后台启动 `run()`，并立即返回 `{ jobId }`。供 `/product-set` 与排障调用；Web chip 不再走此路径。 |
| `cancel(request)` | 中止该 Session 所有的 live 任务，并返回是否已投递取消请求。 |
| `listCandidates(request)` | 在已配置的 `sourceRoot` 下查找直接含子目录 `原图/` 的货号（有深度上限），按相对路径排序返回，并标注 `detailRoot/<relativePath>` 是否已存在。已有品类判定的货号会带上 `category`；本方法从不做判定，因此打开选择器不产生任何厂商调用。未配置 `sourceRoot` 时响亮失败。 |
| `listTemplates(request)` | 返回已校验的模板名称、简介、内联 JPEG 预览、付费／信息页数量，以及每个模板包声明的品牌与品类货架和可服务的范围。结果按作者指定的货架顺序、再按模板内 `order`、最后按模板 id 排列。两个模板包给同一货架 id 写出不同标签或顺序时，整个列表失败。不含新版详情设计的旧模板仍可调用，但不进入选择器。 |
| `resolveCategory(request)` | 判定单个货号的品类，供选择器把详情模板收敛到该品类的货架。已记住的结论直接返回，不调用厂商；否则取该货号 `原图/` 下第一张整件图交给 Ark 视觉判定，并记住结论。并发请求同一货号只买一次判定。文件夹不可读、分类器关闭、缺少 API Key、厂商故障，都算成功结果，只是不带 `category` 并附上 `reason`；只有 `sourceRoot` 未配置或路径越界才会被拒绝。 |

没有 `modelPairId`，也没有 UI `folderId`。缺少 `comfyUrl` 和 `gatewayUrl` 不会导致插件 load 失败。ComfyUI 客户端（`src/comfyui.ts`）和 Toolbox `product_cutout` 客户端（`src/cutout.ts`）在首次使用时，若未配置 `comfyUrl`、`gatewayUrl` 或 `gatewayTokenEnv` 所指环境变量，会响亮失败。每个网关请求都发送 `x-toolbox-token` 和 Workbench 租户头 `x-workbench-workspace-id` / `x-workbench-user-id`（`gatewayWorkspaceId` / `gatewayUserId`；网关拒绝缺少它们的请求）。包内工作流 JSON 在 `workflows/`；帽子模板包在 `templates/`（`hat-62604171-v1/`、`hat-closeup-v1/`、`hat-heart-u-v1/`、`hat-lookbook-v1/`、`hat-rainbow-v1/`、`hat-s-mark-v1/`）；标定主图预设在 `shadows/hat-ps-shadow-v2.5/`（`manifest.json` 加 `regression/` PNG）。Config `workflowsDir`、`templatesDir` 和 `shadowsDir` 默认指向这些包内目录，绝不读取 `process.cwd()`。没有 `mainImageVersion` 请求字段，也没有 V1 产品开关。付费槽把照片尺寸映射到 `imageGeneration` 的封闭宽高比集合；未声明照片区域的页面再 cover-fit 成该槽 JPEG。

选择器里是一整个型麦棒球帽货架，按货架顺序排列：三套按已发布成品制作的风格——`hat-heart-u-v1`（爱心U，男女混拍，七张付费页）、`hat-rainbow-v1`（彩虹型麦，白色棚景一页一配色，七张付费页）、`hat-s-mark-v1`（S型麦，深灰冷调，七张付费页）——之后是 `hat-closeup-v1`（商品近景）、`hat-lookbook-v1`（极简品牌画册），后两者排在货架末尾。每套都以封面页（`01`）和尺码信息（`02`）开头，中间是付费模特页，结尾是洗护与平铺合页和细节展示——`hat-closeup-v1`／`hat-heart-u-v1`／`hat-lookbook-v1` 编号 `09`／`10`，`hat-rainbow-v1` 与 `hat-s-mark-v1` 沿用其成品原有的 `13`／`14`。三张信息页保留现有文案与渲染，平铺和细节使用当前商品的实拍素材。旧模板 `hat-62604171-v1` 保留十一页。

每个模板包都声明 `supportedRanges`；进入选择器的模板包还声明 `detail.taxonomy`——一个品牌和一个品类，各自带分组用的 `id`、`zh`／`en` 标签和作者指定的 `order`。标签本身排不出运营需要的顺序，所以顺序是数据。同一货架内的先后顺序另由 `detail.order`（模板包自己的数字字段，与 `taxonomy` 的 `order` 是两回事）决定，`order` 相同时才回退到按 `workflowId` 排序。`scripts/author-template.ts` 负责生成模板包：`--from-published <images>` 从一套已完成的详情页量出页序、像素尺寸和固定页素材，`--hash <bundle>` 按磁盘文件重写 `manifest.json` 并按运行时的方式加载校验。

`detail.taxonomy.category` 同时也是品类分类器的词表。`resolveCategory` 按「当前已校验目录里有哪些品类」现场拼出提问，所以一个声明了新品类的模板包，靠存在本身就扩展了这个问题：新增产品线是模板创作改动，不是代码改动。某个品类出现之前记下的「判不出来」结论，会在该品类上架后重新判定一次，新货架不会被旧结论挡住。

明确选择 `images` 或 `all` 时，付费槽关闭会导致请求失败。包括 `main-sku` 在内的每个范围都会校验所选模板包，并拒绝模板包未声明的范围；省略范围仍会触达全部分支，因此只服务部分分支的模板包要求调用方显式指定范围。范围与重试字段冲突时拒绝请求。新版模板在 `<商品>/.dsh-images/<workflowId>` 保存已完成的 JPEG 和商品／模板指纹，所有页面齐全后统一替换 `images/`。生成或发布失败会保留上一套；同一次 run 内每页连续尝试三次，仍失败则记入 `failedSlots` 且不替换 `images/`。以相同原图和模板再跑时复用已校验页面。对其他模板或已变化原图的单页重试会失败，需重新生成完整详情。仍有待完成页面时，Host 结果带 `recoveryRoot`，该路径不进入模型可见的 `job_output`；进入的是 `publishedRoot`。

付费页可声明 `master: { asset, role }`：`pose` 提供褶皱与场景，`person` 还要求保留参考人物与服装。母版排在商品参考图之前，商品外观只以商品参考图为准。`color: hero` 固定使用首个商品配色，并把该页排除在其余付费页的配色分配之外。可选的 `photo: { left, top, width, height, background, overlay? }` 将照片完整缩放到页内区域，再叠加与页面等大的版式素材；此模式不裁切生成照片。母版和版式素材都必须列入哈希清单。照片区域越界、母版无法读取或版式尺寸不符时，模板校验失败。固定页仍逐字节复制。

型麦／围巾货架提供 `scarf-original-v1`（围巾·原模特）和 `scarf-new-model-v1`（围巾·新模特），均仅支持 `images`。每套按顺序发布十三页：六张模特页分配商品配色，摆拍及五张细节页统一使用主配色。原模特页保留人物母版；新模特页根据商品参考选择协调的服装、发型与围法，遵循逐页取景范围，不固定原款穿搭，也不保证跨页人物身份一致。第 07 页按已选业务规则逐字节复制 62607059 参考页，所有货号均保留该页现有货号、材质和尺寸。空白母版仅提供构图，花纹、织纹、标牌与流苏以商品照片为准，看不清的细节需要人工验收。

实验模板 `scarf-sweet-model-v1`（围巾·甜美同模特（实验））采用甜美亲和的成年东亚女性与暖白棚拍。第 01 页确定人物，04/05/08/09/10 页把其已完成 JPEG 作为第一张参考，保持脸部与发型，变化姿势和协调穿搭。`identityFrom` 指向没有母版或其他人物来源的付费人物页；拒绝自引用、链式引用、缺失页面和主配色商品页。后续人物页等待来源完成，来源失败时不发起付费请求。重试复用保留的人物来源；重做已发布的来源页会同时选择其关联人物页。人物参考不提供商品外观。人物相似度仍需人工验收，预览图展示目标风格，不代表保证生成的结果。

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
| `categoryVisionEnabled` | `true` | `resolveCategory` 是否可以对尚未记住的货号调 Ark 视觉判定品类。 |
| `categoryVisionBaseUrl` | `https://ark.cn-beijing.volces.com/api/v3` | Ark OpenAI 兼容端点（自动追加 `/chat/completions`）。用套餐端点的部署必须把它设成与角度分类相同的 URL。 |
| `categoryVisionModel` | `doubao-seed-2.0-lite` | 逐货号品类判定的视觉模型。 |
| `categoryVisionApiKeyEnv` | `ARK_API_KEY` | 存放 Ark API Key 的环境变量名。 |
| `categoryVisionMinConfidence` | `0.7` | 置信度低于此值时不给出品类。 |
| `categoryVisionTimeoutMs` | `30000` | 单个货号的品类判定预算（毫秒）。 |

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

该服务 inject `imageGeneration`、`attachments`、`sessions` 和 `storageDomain`（最后一个持有已记住的品类判定）。缺少这些服务的组合不会激活它。可选的 Web 对话 overlay 在 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml)。

<a id="model-experience"></a>
## 模型体验

本 Host 内核无模型面。[`tool-product-pipeline`](../tool-product-pipeline) Consumer 注册面向模型的 `product_set` schema。

#### KV Cache 影响

内核不贡献模型上下文；付费槽是独立的 `imageGeneration` 请求，其 token 属于该厂商内核。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- **不进默认 web-app roster，走 overlay 挂载** — `dsh-base` 和 `web-app` 不插入本内核：缺少部署相关的 `sourceRoot` / `detailRoot` / `comfyUrl` / `gatewayUrl` 时首次 `run` 会响亮失败。[Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) 会同时组合本内核与 `ui-product-pipeline`、`tool-product-pipeline`、`tool-video-to-prompt` 包。
- **后台工具是独立 Consumer** — 只有组合了 `tool-product-pipeline` 与 `jobs` / `tool-jobs` 时，长任务才进入 agent loop；`/product-set` 仍是非模型的 Remote/slash 路径。
- **无主体库** — 付费槽不传 `modelPairId`。逐页人物母版，或被 `identityFrom` 指定的付费人物页，都可以提供身份参考，但不保证各槽模特一致。
- **不装历史阴影预设** — 内核只加载 `hat-ps-shadow-v2.5`。旧包、候选加载器和 `PRODUCT_MAIN_V2_ENABLED` 留在 Workbench。
- **进程内货号/抠图调度** — 同货号串行与并发上限仍在本内核内；`ctx.jobs` 只为 tool Consumer 包装整次 run 的准入。
- **品类只做导航，不做约束** — `run` 与 `start` 接受任意货号×模板组合。分类器把围巾读成帽子，代价只是在选择器上多点一次「显示全部模板」，而不是一次被拒绝的运行。没有人工覆盖入口：货号的 `原图` 变化时会自动重判，`resolveCategory` 带 `refresh` 可按需重判。
- **品类判定存在 Host 侧 domain** — 由 `product_category` 存储域记住，共享盘零写入，也不需要任何人维护标记文件。记录按货号相对路径的摘要做键，改名或移动文件夹的代价是重判一次。不再满足 schema 的旧记录会被备份跳过，而不是让打开失败。
- **阶段耗时走结构化日志** — 每次 `run` 向 `console.info` 写一行 JSON（`kind: product-pipeline.timing`），覆盖预处理、抠图、Comfy 上传/提交/轮询（含 `queueMs`/`runMs`）/下载、白场主图与 SKU、独占锁等待/占用、发布。不进入会话事件或 `job_output`；测试可替换 sink。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

迁移边界内核 Agent Note（见概述中的链接）负责计划中的主机服务方向；改动此处描述的发布或请求语义时，请重新核对阶段计时日志行。

不发布运行时不变式伴生入口；进程内调度器是实例局部的，不构成会话日志事件序列，每次运行都把暂存数据保留在该次调用内。

</details>
