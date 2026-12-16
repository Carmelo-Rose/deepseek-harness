---
description: "生成云端商品主图、本地 SKU 与详情页，支持持久恢复和各分支独立交付。"
kind: "package-reference"
---

# @deepseek-ai/dsh-product-pipeline

[English](README.md) | 中文

## 概述

可选的 `colorOptions` 请求按货号准备实拍图，返回缩略图、绑定原图的分组标识和模板页号。单张指定优先于全局主色。全局选色会合并确认相同的整件照角度，保留无法确认的角度。仅当目标颜色缺少相应角度时，云端生成才增加第二张参考图提供配色和标识。单张重做会核对原任务、原图摘要和当前成品。详情恢复按页记录颜色，模板指纹独立校验。

网关模型策略可独立指定角度识别模型；云主图整品识别和详情分类继续使用既有分类器配置。

云端 Image2 从完整商品原图生成主图，SKU 在本地抠图与 WhiteField 出图前区分款式。主图、SKU 和详情成品独立交付到 `detailRoot`，右下角带淡色「AI 生成」水印，`原图/` 保持无水印。云端主图要求商品根目录、附件存储、视觉分类器和生图厂商；本地分支还要求 ComfyUI 与 Toolbox 网关。[Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) 挂载商品工具和选择面板。

## 目录

- [服务](#service)
- [已安装的详情模板](#installed-detail-templates)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="service"></a>
## 服务

| 方法 | 行为 |
|---|---|
| `run(request)` | 生成 `main`、`sku`、`main-sku`、`images` 或 `all`。`mainBackend` 默认 `cloud`；显式 `comfyui` 使用本地标定主图流程。仅主图／SKU 范围不加载详情模板。`workflowId` 在包含详情时选择详情模板。调用者取消与一个共同截止时间限制所有分支。 |
| `start(request)` | 返回稳定 `jobId` 前持久保存请求、原图哈希、截止时间及激活状态。`onlyMain` 接受由非空源文件名词干组成的数组；省略或传入空数组会选择全部原图，其他值在准入前拒绝。原 Session 必须有持久写入服务及已就绪的 workspace registry。商品任务提供者在重启后恢复同一个逻辑任务及已接单的厂商 ID。 |
| `cancel(request)` | 取消指定 Session 拥有的持久任务，保留已交付成品并停止后续收集。 |
| `listCandidates(request)` | 配置业务文件夹后，空请求只返回导航目录，不访问文件系统；传入 `browseFolder` 时只在该已配置目录内有界遍历。未配置业务文件夹时，空请求遍历 `sourceRoot`。货号文件夹直接含 `原图/` 子目录，并标注对应输出目录是否存在。选择未配置的目录以 `invalid-request` 失败；`sourceRoot`、所选目录或输出根读不到时以 `root-unavailable` 失败，`reason` 区分 `missing`／`denied`／`unavailable`，消息只说明失败种类，不带 Host 绝对路径。`browseRoots` 不在这次扫描里。 |
| `listBrowseRoot(request)` | 列出一个已配置 `browseRoots` 目录的直接子项。`label` 是该路径的最后一段，`relativePath` 是其下以 `/` 分隔的路径；空路径列出该目录本身。目录排在文件前面。绝对路径留在 Host。未知名称或越出该目录的路径以 `invalid-request` 失败。Host 读不到该目录时以 `root-unavailable` 失败，消息只说明失败种类，不带绝对路径。列出的文件不能作为一次商品目录运行。`【商品套图-原图-运营】` 下的目录是货号文件夹；其他浏览根里的目录只是再列一层。该运营根下直接列出的目录带 `hasPublishedOutput`，对应成品目录已存在时为真。文件和其他列表都不带这个字段。 |
| `listTemplates(request)` | 返回已校验的模板名称、简介、预览 URL、付费／信息页数量，以及每个模板包声明的品牌与品类货架和可服务的范围。已发布的模板目录可从授权公共目录读取；私有目录仍在本地校验模板包。每项同时返回 `previews`，即放大预览按页序排列的样图 URL；未声明 `detail.previews` 的模板包只返回卡片图这一张。需要认证的预览路由按需提供 240 像素 WebP 缩略图（`thumb=1`）、长边不超过 1600 像素的显示图（`w=1600`），或已校验的原文件。未配置 `unified-storage` 时，成功响应允许浏览器私有缓存；启用租户权限校验后使用 `private, no-cache`，并在返回 `304` 前重新校验根目录权限和原图摘要。编码结果由 Host 预览缓存复用。结果按作者指定的货架顺序、再按模板内 `order`、最后按模板 id 排列。两个模板包给同一货架 id 写出不同标签或顺序时，整个列表失败。不含新版详情设计的旧模板仍可调用，但不进入选择器。配置 `templateNamesFile` 后，文件中的中文名称会替换 `name.zh`，被改名货架下的每个选项还带有 `shelfName`。 |
| `templateUsage({})` | 返回当前配置租户的模板启动次数、首次／最近使用时间（Unix 毫秒）和目录可用状态，按次数降序排列。当前未使用的模板次数为零、时间为 null；移除模板后仍保留次数。 |
| `capabilities({})` | 返回部署默认主图来源、云端型号、ZIP 下载路由、配置源根目录时可用的原图预览路由，以及已配置的上传控件和上限。 |
| `commitUpload(request)` | 把一批已上传文件整体替换为 `<uploadFolder>/<货号>/原图/`，返回可直接选中的商品路径。批次为空、超限、有重名 stem，或该货号正在本 Host 生成时拒绝，且不动现有原图。 |
| `discardUpload(request)` | 删除未完成的批次；`原图/` 保持原样。 |

配置可选的租户 `unified-storage` 插件后，`listCandidates` 会向公共商品索引查询经过授权、按关键词过滤的游标分页，并由 Host 合并当前租户的成品状态。私有或未编入索引的目录仍沿用 Host 扫描。只有已授权并发布的模板目录可以共享；自定义名称和审核候选仍是私有数据。

`start()` 在操作者启动、核对并切换迁移前，继续使用现有 `product_jobs` 存储。只有显式执行 `switch` 后，租户 SQLite 任务库才成为权威来源；恢复时按所有者查询未完成任务和待交付任务。回退会在暂停任务写入期间把 SQLite 最新记录复制回旧存储，并要求存在持久备份。切换后，如果租户插件或数据库不可用，任务操作会失败，不会回退到旧库。

启用 `unified-storage` 后，预览与 ZIP 路由使用租户本地的成品文件清单。启用扁平成品目录时，货号列表会提前读取成品目录名并最多复用 10 秒。手动刷新和本机发布都会使旧状态失效。成品目录仍是权威来源，目录时间戳变化时重新读取，且每次读取都会复核租户输出权限。直接读取文件和 ZIP 使用 `no-store`。有索引的成品清单和 `display=1` 全分辨率预览支持私有缓存重新验证。预览底栏通过 `thumb=1` 请求长边不超过 240 像素的 WebP 缩略图，复核权限和当前文件后可供浏览器私有缓存重新验证。大图保持原始字节。

<a id="installed-detail-templates"></a>
## 已安装的详情模板

「商品套图」选择器列出 `templatesDir` 中通过校验的模板包，默认使用包内模板。自定义目录提供完整目录；如需继续使用内置模板，也需将其完整模板目录放入其中。选择模板、确认当前商品的五项参数后，通过正常商品套图流程生成。新增固定母版模板通过仓库模板包制作；素材准备与视觉验收见[模板 skill](../../../.agents/skills/dsh-add-product-set-template/SKILL.md)。

`hat-fairwhale-v1` 与 `scarf-fairwhale-v2` 显示在常规模板中。两套均通过 `images` 提供九页详情，并始终输出允许五项值留空的参数卡。旧版 `scarf-fairwhale-experimental-v1` 仍可供历史任务调用，但不再显示在选择器中。帽子的九张大图预览展示工作簿原稿；围巾的预览展示换品生成样张。帽子的 `source-map.json` 记录工作簿「周强」第 2 行、D2–T2 图片锚点、原始提示词、尺寸及源文件哈希。运行时提示词仍由 `template.json` 定义。围巾的 `operator-release.json` 记录操作方的正式上架授权、两套完整九页运行、对应 ZIP 检查及精确提示词哈希。这些记录不代表人工逐页验收或实物工艺核实：正反面收边近照和实际马克华菲商品声明仍待核实。

无需改动模板包即可覆盖显示名称（模板包的 `template.json` 受 `manifest.json` 的 sha256 约束）。将 `templateNamesFile` 设为版本 1 JSON 文档的绝对路径：`{ "version": 1, "templates": { "<workflowId>": { "zh": "…" } }, "shelves": { "<brandId>/<categoryId>": { "zh": "…" } } }`。`listTemplates` 每次调用都会重新读取，修改后无需重启即生效：模板条目替换 `name.zh`，货架条目成为该品牌与品类的中文 `shelfName` 标题（`brand` 与 `category` 保持模板包声明的值）。英文名称从不被覆盖，指向不存在的模板或货架的条目会被忽略。文件不存在表示没有覆盖。文件无法读取、不是 JSON 或不符合版本 1 结构（包括出现未知字段）时，目录列表会以可操作的提示失败，而不是悄悄列出原名称；修复或删除该文件即可恢复。

已安装的 `managed-*` 模板包及其验收记录仍可读取。选择器列出 `.managed-active.json` 指定的版本；保留的旧版本仍可由运行中任务按 `workflowId` 加载。托管 PNG 模板校验已验收的模型、提示词哈希、素材哈希与固定像素；已有 JPEG 模板沿用原格式。更换模型、提示词或素材后，需要重新通过实际运行样张与视觉验收，才能安装新版本。直接生图样张不代表商品套图流程已经通过验收。

批量去 logo 自动识别左上角固定的红色标识。红色连通域在左上 50% 内查找，只保留起点落在左上 30% 的部分。框外 6 像素为纯色时在本地修补；若更外侧 28–48 像素是另一种纯色，则用其填充浅底，并向框内羽化 8 像素。纹理背景通过 `workflows/logo-inpaint.json` 的 `LoadLaMaModel`、`LaMaInpaint`、`InpaintCrop` 和 `InpaintStitch` 处理。只写回识别框内：PNG 框外像素不变，JPEG 使用质量 95 和 4:4:4 采样。无 logo 图片按字节复制，非图片忽略。识别不确定的图片不修改，计为未完成而非修复成功。不支持去水印。

输入框入口把文件夹发送到按日期命名的独立会话，不触发模型回合。Host 接受前显示上传进度，接受后显示处理进度。`logoRemovalConcurrency` 限制同一 Host 内文件夹批次和 Image2 任务的总并发数。Web overlay 使用四路并发。配置 `logoOutputDir` 后，文件夹成品直接保存到 `<logoOutputDir>/<上传相对路径>`，不同上传文件夹中的同名文件互不覆盖；后一批次会覆盖前一批次的同名相对路径。导出失败会将该图片标为失败，同时保留本地成品；重试已有成品只重试导出。overlay 默认使用 `P:\\团队空间\\包罗\\【Agent生成导出-待审】\\去logo`，不再随 `detailRoot` 变化，可用 `PRODUCT_LOGO_OUTPUT_DIR` 覆盖。`GET /api/product-pipeline/logo-removal?batch=` 仅查看已有批次进度；会话结果卡片提供 `GET ?op=zip&batch=&ids=` 下载已完成图片的 ZIP。该页面不提供手工框选。

配置去 Logo 存储后，`ctx.imageLogoRemoval` 复用同一套识别和修补处理 Image2 附件。每张附件独立判定，使用 Image2 接收并归一化后的像素。图片生成负责这些图片的结果、历史和下载。

Host 带 Connection 时，内核挂载需鉴权的下载、图片预览路由及可选上传路由。`GET|HEAD /api/product-pipeline/preview?relativePath=` 返回当前成品目录和位图条目；添加 `&file=` 可读取列表中的一张 JPG/JPEG/PNG/WebP 图片。预览排除私有文件和越界链接。Windows 上同一卷的盘符、UNC 和 `\\?\` 前缀仍返回该图片。`realpath` 无法解析该卷时，仅当列出的路径是普通文件且路径中没有 junction 才返回。预览禁用缓存与内容嗅探，不启动生成。`GET|HEAD /api/product-pipeline/download?relativePath=` 把该商品已发布的 `主图/`、`SKU/`、`images/` 和顶层文件以不压缩 ZIP 流式返回；恢复记录、发布暂存和备份目录不进包，未发布的商品返回 404。配置 `uploadFolder` 时，`POST /api/product-pipeline/upload?code=&uploadId=&name=` 把单张 JPG/JPEG/PNG 流式写入隐藏批次目录 `<货号>/.upload-<uploadId>/`；超限文件以 413 截断且不留残余。路由错误只给出校验原因，不暴露 Host 路径。

原图预览路由需要鉴权，只读取已配置源根目录下货号直属的 `原图/` 文件夹。路径 `【商品套图-原图-运营】/<货号>` 改为列出该浏览根子目录自己的 JPG、JPEG 和 PNG，不读取 `原图/`；品牌路径仍读取 `原图/`。`GET|HEAD /api/product-pipeline/original-preview?relativePath=` 按文件名数字顺序列出非隐藏的 JPG、JPEG 和 PNG 文件名，并附带 `versions`：每个文件名对应 `mtimeMs-size`。目录内没有支持的图片时返回空清单。`file=` 读取一张图片。`thumb=1` 返回长边不超过 240 像素、保持原比例的 WebP 缩略图。`w=1600` 返回长边不超过 1600 像素的显示图：文件大于 128KiB 或任一边超过 1600 时为 WebP，否则返回原始字节。启用统一存储时，Host 按目录标识和修改时间短时复用共享来源中每个货号的图片清单，返回清单或图片前重新校验权限。浏览器用 ETag 私有复用文件清单、版本匹配的缩略图和显示图。版本缺失或过期的图片以及直接读取的原图使用 `private, no-store`。未启用统一存储时，浏览器仍可私有缓存版本匹配的图片，清单使用 `no-store`。预览缓存命中时，Host 校验已打开的文件后跳过完整原图读取。文件缺失或无法读取时返回错误，消息不暴露 Host 绝对路径。

主图、SKU 与详情成品右下角带低对比度、柔化边缘的「AI 生成」水印（12% 白色填充，搭配低透明度描边和阴影），`原图/` 保持无水印。水印在发布时只加一层；加不上水印的成品不会发布。

云端主图先保存每张原图附件，再分类。仅完整商品照片自动生成；细节照片排除，无法确认的原图要求通过 `onlyMain` 明确选择。原图哈希与分类器身份缓存分类结果。每张符合条件原图以 `cloudMainModel`（默认 `gpt-image-2-vip`，`cloudMainImageSize` 2K 档）请求一张 1:1 图，保存为 `cloudMainOutputSize`（默认 1440×1440）PNG，并要求视觉验收阴影、logo、缝线、纹理、颜色与轮廓。生成式精修不保证像素完全一致。必读 Session 事件在调用模型前保留实际型号、提示词、原图哈希与附件；终态记录分支结果和已验证交付。

商品套图不受账号模型白名单和每日图片额度限制：Host 不查询 `entitlementPolicy`，云端生成器接受的任何型号都可以配置。异步任务 ID 在轮询前持久保存。接单响应丢失且无任务 ID 时标记未知，人工重试前须核查原厂商任务。厂商自己把已接单任务报告为失败时，该原图在 `cloudMainFailedTaskRetryDelayMs` 之后最多获得 `cloudMainFailedTaskRetries` 个替换任务；每个替换任务都重复新提交的所有者检查、模型输入日志和检查点，等待会超过作业时限时不再启动替换任务。内容审核拒绝会结束该任务，无替换任务。每个失败任务连同厂商消息和原始 JSON 失败体保存在检查点的 `failureLog`，最终失败会报告已重试次数。这些字段出现之前冻结的作业从不重试。ComfyUI 恢复复用已知 prompt ID；队列与历史均缺失时标记未知。时限不会重置；失败或取消后仍保留已交付文件的哈希记录。

原所属会话可在重启后通过 `job_output` 再次读取终态商品结果。持久读取标记不会移除结果；完成通知在交付到 Session 后另行确认。路径交付下，成功结算不进入完成通知队列：Session 结算事件及其结果卡即交付，不产生通知或汇报轮。下载交付与非成功结果保留通知流程。

模板使用数据保存在 `product_template_usage` domain，按 `gatewayWorkspaceId` 和 `workflowId` 区分；各租户须配置不同的 workspace id。包含详情页的生产任务通过校验并取得文件夹执行名额后，在生成前记录一次启动，后续失败或取消仍保留。手动重试详情页计为新的一次启动，页内自动重试不重复计数。预览、仅主图／SKU、进入执行前拒绝或取消的请求及 `testMode` 均不计数。新模板进入目录后无需额外统计配置。次数从启用此功能开始累积，不推算过去的使用量。记录和查询要求挂载 `storage-domain` 及其存储提供者；存储不可用时在生成前拒绝操作。未设置 `templateUsageTenantsDir` 时，查询只返回本工作区。设置该绝对目录后，查询把每个子目录 `storages/product_template_usage.json` 按模板相加，与 Baoluo Console「商品模板统计」的使用次数相同；记录仍只写入本工作区。目录不存在时查询失败，卡片不显示次数。

产品参数由请求中的 `parameters` 五字段快照决定，不读取历史或推断商品事实。帽子 V2 模板用本地排版替换固定尺码页：空白项隐藏，全空或省略参数时跳过该页；过长文本拒绝生成，不截断。原 V1 模板保留，可按 id 调用；选择器只展示后继版本。详情恢复校验包含参数，参数变化后须生成完整详情图；完整发布会移除旧参数页。`parameterHistory` 按 `relativePath` 读取单个商品，或用 `brandFolder` 限定 sourceRoot 下第一层品牌文件夹的确认记录；该范围包含品牌下的业务文件夹，不包含其他品牌，范围外的商品路径和非第一层目录会拒绝；省略两项时列举当前 sourceRoot，`saveParameters` 保存变化后的完整快照，包括清空；历史在确认时保存，与生图是否成功无关。对于 `【商品套图-原图-运营】/<货号>`，读取和保存参数时直接使用运营根目录下的货号文件夹，无需「原图」子目录。Windows 运营目录也支持原生路径解析误报目录不存在的磁盘。将 `brandFolder` 设为运营目录名即可单独列出运营历史。历史操作要求挂载 `storage-domain` 及其存储提供者，缺失时明确失败；数据沿用该存储实例的可见范围。

SVG 叠图、参数值、版式标题、说明和文字品牌标记使用包内 `fonts/` 的思源黑体 CN（Source Han Sans CN）绘制：Light 300、Regular 400、Medium 500、Bold 700。每个进程把只包含该目录的 fontconfig 文件写进私有临时目录，再在子进程初始化 fontconfig 之前用这份文件启动子进程；子进程不加载宿主机字体文件，父进程环境保持不变，空闲子进程不会拖住本进程，停止信号会删掉该目录。西文使用同一套字形。粗体用 Bold，正文用 Regular，细字用 Light，字重 500 用 Medium。缺少字体文件或临时目录不可写时，在第一次付费生图请求之前失败，并且不会重试；构图过程中的字体失败会停掉这次运行的其余页面，不再发起下一次付费请求。

没有 `modelPairId`，也没有 UI `folderId`。缺少 `comfyUrl` 和 `gatewayUrl` 不会导致插件 load 失败。ComfyUI 客户端（`src/comfyui.ts`）和 Toolbox `product_cutout` 客户端（`src/cutout.ts`）在首次使用时，若未配置 `comfyUrl`、`gatewayUrl` 或 `gatewayTokenEnv` 所指环境变量，会响亮失败。每个网关请求都发送 `x-toolbox-token` 和 Workbench 租户头 `x-workbench-workspace-id` / `x-workbench-user-id`（`gatewayWorkspaceId` / `gatewayUserId`；网关拒绝缺少它们的请求）。包内工作流 JSON 在 `workflows/`；帽子模板包在 `templates/`（`hat-62604171-v2/`、`hat-closeup-ulzzang-v2/`、`hat-it-street-style-v1/`），名创纯提示词模板包（`miniso-winter-hat-v1/`、`miniso-three-piece-set-v1/`、`miniso-touchscreen-gloves-v1/`、`miniso-antler-gloves-v1/`、`miniso-rabbit-gloves-v1/`、`miniso-earmuffs-v1/`、`miniso-scarf-v1/`、`miniso-baseball-cap-v1/`、`miniso-two-piece-hat-v1/`、`miniso-warm-mask-v1/`）和马克华菲纯提示词模板包（`fairwhale-winter-hat-v1/`、`fairwhale-plaid-scarf-v1/`、`fairwhale-baseball-cap-v1/`、`fairwhale-earmuffs-v1/`、`fairwhale-warm-mask-v1/`）也在同一目录；标定主图预设在 `shadows/hat-ps-shadow-v2.5/`（`manifest.json` 加 `regression/` PNG）。Config `workflowsDir`、`templatesDir` 和 `shadowsDir` 默认指向这些包内目录，绝不读取 `process.cwd()`。没有 `mainImageVersion` 请求字段，也没有 V1 产品开关。付费槽把照片尺寸映射到 `imageGeneration` 的封闭宽高比集合；未声明照片区域的页面再 cover-fit 成该槽 JPEG。付费详情页明确请求 `gpt-image-2`；该选择仅属于商品套图内核，不改变共享 image-generation 的默认型号。

选择器在「型麦-IT棒球帽」货架直接展示正式模板 `hat-closeup-ulzzang-v2`（「年轻人群25-40」）和 `hat-it-street-style-v1`（「男女街头穿搭」）。其中原有 `hat-closeup-ulzzang-v2` 支持详情图和整套；整套使用所选主图来源与本地 SKU，详情图使用此模板。它的四张付费人像页逐字使用提供的四段提示词作为各页取景描述；生图请求另加商品参考图保真约束与输出尺寸。折叠的 Beta 实验区不再收录已删除的型麦帽子和围巾实验模板，也不再收录这些已转正的纯提示词模板。已移除的商品近景和极简品牌画册模板既不展示也不能调用。详情模板保留各自的页序和固定信息页；旧模板 `hat-62604171-v2` 仍可调用，保持十一页。

`hat-it-street-style-v1` 支持详情图和整套，依工作簿详情顺序生成三张女性、三张男性独立人像。第 01–03、06 页为 1086×1448，第 04–05 页为 1254×1254。第 09 页以既有 790×688 洗护素材加当前商品配色平铺 610 像素组成；第 10 页用当前商品细节实拍或现有回退素材拼成 790×1026。六页取景正文与工作簿及 `source-map.json` 逐字一致，包含占位符；提示词组装器在正文之外添加商品参考图约束。六张未改动的源图仅作风格记录，不作为生图参考。帽子颜色、文字、刺绣、版型和材质只由当前商品实拍决定；商品本体的 logo 与织唛不是页面文字或水印，须保留。实际生成保真度仍需视觉验收。

名创货架（`miniso`，order 3）包含六套纯提示词正式模板，仅支持 `images`：`miniso-winter-hat-v1`（冬帽）、`miniso-three-piece-set-v1`（三合一），共享手套品类的 `miniso-touchscreen-gloves-v1`、`miniso-antler-gloves-v1`（九页）和 `miniso-rabbit-gloves-v1`，以及 `miniso-earmuffs-v1`（耳罩）。每页都是 `model` 槽，没有母版、overlay、固定信息页或参数卡。`source-map.json` 保留原始提示词、图片锚点、JPEG 与尺寸：前五套来自工作簿 sheet `周强` 第 2–6 行，耳罩来自企微智能表 `11.28同步模板` 第 26 行。运行时取景保留场景、动作、构图和光线，但移除示例商品的配色、材质、装饰与结构描述。当前商品实拍是唯一外观参考；动作不得导致新增缺失部件或改变商品结构。保留源图仅作风格记录，不作为生图参考。预留排版区与注明后期处理的文字保持留白；只渲染页面明确印出的引号内文案。禁止擅加角落商品缩略图；冬帽海报保留底部横排小图，采用与中央商品相同的参考色位。人像页添加皮肤质感指令；静物与面料微距页用 `color: hero`。提示词约束不保证商品保真，每张生成图须与上传原图逐页对照后才能验收。[冬帽评审 overlay](../../../examples/web-cordis/product-pipeline-miniso-winter-hat.cordis.yml) 与[评审记录](../../../examples/product-template-review/miniso-winter-hat-review.json) 记录实际采样证据和未解决的偏差。

同一份企微智能表再增加九套正式纯提示词模板，每个剩余品牌-项目取提示词最完整的一条：`miniso-scarf-v1`、`miniso-baseball-cap-v1`（九页）、`miniso-two-piece-hat-v1`、`miniso-warm-mask-v1`、`fairwhale-winter-hat-v1`（九页）、`fairwhale-plaid-scarf-v1`（八页）、`fairwhale-baseball-cap-v1`（九页）、`fairwhale-earmuffs-v1`（九页）和 `fairwhale-warm-mask-v1`（九页）。规则与其余名创纯提示词模板相同。各 `source-map.json` 记录智能表记录 id、原始提示词和保留的 JPEG。同一分类里其余带提示词的行也各自成为一套正式模板，一行一套。两条没有提示词的记录没有入库，围巾-通用仍是已有的 `scarf-universal-v1`。提示词约束不保证商品保真，每张生成图仍须与上传原图对照后才能验收。

`scarf-universal-v1`（围巾·通用）在通用／围巾货架作为正式模板展示，仅支持 `images`。十页依次包含四张冬日木屋／雪景人像、一张静物、四张面料／流苏细节，以及本地绘制的 790×730 参数卡。`source-map.json` 固定工作表单元格、页号与 JPEG 后缀的映射；第 10 页来自 `_08` 后缀，不按文件排序。裁切的造型参考只提供人物、构图、场景与光线；颜色、织纹、流苏与织唛仅以当前商品实拍为准。固定叠图提供标题、边框和第 09 页白色分隔带。生成照片保留当前商品实拍中可见的 logo、品牌文字和织唛；禁止添加页面文字和水印的要求不适用于这些商品本体细节。输出文案不包含样例品牌、货号、材质与性能声称。`detail.parameterPage.alwaysPresent` 保留第 10 页和五个字段标签，缺失值留空；选择器不提供关闭选项。参数底图保留原始背景、标题、标签和备注，仅填充五项参数值区域。参数保留在原有固定行内。材质最多换成两行，仍放不下的文本在生成前拒绝，不截断。参数在本地绘制，不发送给生图模型。正式使用前须经授权完成视觉验收，核对参考风格与实际商品细节。

`scarf-pierre-cardin-v1`（皮卡·围巾）作为独立皮卡／围巾货架的正式模板，仅支持 `images`。它按工作簿 E2–U2 单元格顺序生成九张图片，并用已确认的商品字段本地绘制第 10 页 790×730 参数卡，字段留空时该页仍然输出。该页使用参数底图，每个值只占固定 240px 值列中的一行（28px 字号、43px 行距）：首尾空白会被去除，CRLF 视为 LF。值含换行，或宽度超过 240px（按非 ASCII 字符 1em、可打印 ASCII 字符 0.55em 估算），会在生成前以 `parameter <field> exceeds page capacity` 拒绝，页面合成时还会按渲染后的实际宽度再检查一次。值不会被折行、缩小或截断，空值保持空白。`source-map.json` 留存每页图片锚点、两层 drawing 关系及原提示词；十九张工作簿源图仅留档。每张生成照片使用由对应工作簿照片制作的中性母版和当前商品同配色实拍；母版引导原页人物、服装、围法与褶皱；第 01、05 页缩短尾幅，为当前商品完整流苏留位；第 02 页保留满幅面料照片。第 01、06 页只把商品参考实拍裁至测得的商品范围，并保留原图尺寸 4% 的留白；人物母版仍使用整幅照片。九页照片设定 `photo.fit: cover`，填满母版照片区域；未设定时仍按 `contain` 排版。固定 PNG 叠图保留页面文案和皮卡标识，包括原工作簿的材质与性能声明。第 01 页用稀疏叠图安放页眉和标识；第 05 页使用完整生成的人像照片。这些固定文字可能与当前商品已确认参数不一致，发布前须人工核对。模板设置 `promptProductFacts`，已确认字段变更会使已恢复的图片失效。付费请求把非空的已确认货号、品牌、名称、材质和尺寸作为商品事实；商品外观及本页取景可见的织唛以实拍为准，空字段不由模型从工作簿推断。预览仅展示工作簿样例，实际出图仍需逐页验收围法与商品细节。

同一皮卡品牌另有三套纯提示词正式模板，仅支持 `images`：`pierre-cardin-striped-scarf-v1`（皮卡·条纹流苏围巾，五页）、`pierre-cardin-gloves-v1`（皮卡·手套，七页）和 `pierre-cardin-baseball-cap-v1`（皮卡·棒球帽，七页）。它们来自企微智能表视图「12.3同步模板」，没有母版、叠图或参数卡，规则与其余纯提示词模板相同。已有的 `scarf-pierre-cardin-v1` 仍是带母版的皮卡围巾。提示词约束不保证商品保真，每张生成图仍须与上传原图对照后才能验收。

每个模板包都声明 `supportedRanges`；进入选择器的模板包还声明 `detail.taxonomy`——一个品牌和一个品类，各自带分组用的 `id`、`zh`／`en` 标签和作者指定的 `order`。标签本身排不出运营需要的顺序，所以顺序是数据。同一货架内的先后顺序另由 `detail.order`（模板包自己的数字字段，与 `taxonomy` 的 `order` 是两回事）决定，`order` 相同时才回退到按 `workflowId` 排序。可选的 `detail.provider` 记录来源表的创建人，选择器将其显示在模板名称下方。`scripts/author-template.ts` 负责生成模板包：`--from-published <images>` 从一套已完成的详情页量出页序、像素尺寸和固定页素材，`--hash <bundle>` 按磁盘文件重写 `manifest.json` 并按运行时的方式加载校验。`--hash` 拒绝带 CRLF 换行的 `template.json`：Git 以 LF 提交该文件，CRLF 字节的摘要在记录它的同一个提交里就已经失效。

显式 `images` 或 `all` 在付费详情关闭时拒绝。包含详情的范围校验模板支持；仅主图／SKU 不需要详情模板。范围与重试字段冲突时拒绝。详情恢复在 `<商品>/.dsh-images/<workflowId>` 保留已验证 JPEG 或 PNG 页面，全部请求页面齐全后才替换 `images/`；失败保留上一套。非候选审核时，每个详情页最多三次尝试。原图、参数或模板变化时要求完整详情生成。恢复路径仅对 Host 可见。

付费页可声明 `master: { asset, role }`：`pose` 提供褶皱与场景，`person` 还要求保留参考人物与服装。`hat` 保留原人物、服装、场景和光线，仅根据商品实拍替换中性帽区；保留帽檐、头发、耳朵和手指遮挡，不补造实拍没有的结构。母版排在商品参考图之前，商品外观只以商品参考图为准。显式标记 `person: false` 的页面还会在整件商品照之后接收与所选配色最接近的已分类微距照，总数受供应商参考图上限约束；人像页仍使用整件商品参考。命名为 `x_N` 的细节图仍用于本地细节排版，不会在此追加为生图参考。`color: hero` 固定使用首个商品配色，并把该页排除在其余付费页的配色分配之外。可选的 `photo: { left, top, width, height, background, overlay? }` 将照片完整缩放到页内区域，再叠加与页面等大的版式素材；此模式不裁切生成照片。母版和版式素材都必须列入哈希清单。照片区域越界、母版无法读取或版式尺寸不符时，模板校验失败。固定页仍逐字节复制。

固定 PNG 模板可用 `detail.tiledPages[slot]` 声明底图素材、有界 `area` 以及 `gapX`/`gapY`。本地渲染器使用已预处理的商品前景，把全部实际配色排入该区域；前景数量缺失或多余时拒绝。PNG 校验要求 `source-XX.png`，并核对照片叠图洞、颜色陈列区或五行参数值区域外的固定像素。参数卡继续本地绘制，缺失值留空，超长内容在付费生成前拒绝。

`master.padToAspectRatio: true` 把原母版居中补白至选定生图标准比例，不拉伸原页。仅母版补白，商品参考图不变。返回图须在一像素舍入范围内符合该比例，再缩放到画布并裁回原页。省略该标记或设为 `false` 时，保持原提示词与渲染。

仅 Host 可配置的 `templateReview` 准入一个未签署审核元数据、未公开列出、`beta` 状态且 workflow id 不以 `managed-` 开头的候选。必须显式配置绝对路径的私有 `sourceRoot`、`detailRoot` 和 `templatesDir`；拒绝包内正式目录和 `testMode`。正常商品请求与参数表单保持不变。候选请求通过持久任务 `start` 发起，并显式设置 `range: images`。首次 `onlySlots` 可把真实部分页保留在私有恢复存储中；完整模板的所有页面齐全后才替换 `images/`。采样不会安装模板或批准审核。

`templateReview` 必填 `workflowId`、稳定的 `campaignId`、`paidLimit` 和 `priorPaidSubmissions`。持久预算跨候选修订计算既有提交、失败和结果未知的请求。仅清单变化时，若 workflow、顺序一致的原图哈希、可选 `sampleKey` 和完整供应商请求哈希相同，就复用最新匹配样图；当前精确键优先。复用不新增预算预留，失败或未知样图仍为终态。供应商输入或原图变化会新增预留。已受理任务恢复原任务，不重新提交。原收取时限过后，恢复只查询一次结果，并以新的配置时限约束图片下载；结果仍在等待或无法确认时保留任务 ID 并失败，不继续轮询。审核页生成失败后不自动重试。完成实样验收仍要求真实抠图和生图供应商可达。

仓库专用的[马克华菲围巾审核覆盖层](../../../examples/web-cordis/product-pipeline-fairwhale-scarf.cordis.yml)通过正常商品套图选择器提供[九页未签署候选](../../../examples/product-template-review/templates/scarf-fairwhale-v1/template.json)。将 `PRODUCT_REVIEW_SOURCE_ROOT` 和 `PRODUCT_REVIEW_DETAIL_ROOT` 设为绝对路径的私有目录，`PRODUCT_REVIEW_TEMPLATES_DIR` 指向当前检出的 `examples/product-template-review/templates`，再运行 `pnpm dsh web --patch examples/web-cordis/product-pipeline-fairwhale-scarf.cordis.yml`。选择“马克华菲·围巾（待验收）”和详情图，五项参数均可留空。隔离活动在此前 27 次直接 ImageGen 调用之外允许新增 16 次提交；[审核记录](../../../examples/product-template-review/scarf-fairwhale-review.json)保留边缘、细节真实性和固定商品声明的未决项。候选不进入正式目录或发布包，仍须真实试样和人工验收。

`identityFrom` 指向没有母版或其他人物来源的付费人物页；拒绝自引用、链式引用、缺失页面和主配色商品页。后续人物页等待来源完成，来源失败时不发起付费请求。重试复用保留的人物来源；重做已发布的来源页会同时选择其关联人物页。人物参考不提供商品外观。

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `sourceRoot` | 省略 | 商品源文件夹的绝对根目录。未配置时首次 `run` 响亮失败。 |
| `browseFolders` | `[]` | `sourceRoot` 下按顺序列出的两层「品牌/业务」路径。只扫描并接受这些目录；留空时保持平铺货号列表。 |
| `browseRoots` | `[]` | 品牌行之后列出的绝对目录，行名取路径最后一段。点开一行时按一层目录列出其直接子项。`【商品套图-原图-运营】` 的子目录是一次商品运行，图片是该文件夹里的直接文件。其他浏览根不是运行来源。 |
| `candidateScanConcurrency` | `8` | 每次货号列表扫描的并发目录操作数，范围为 1 至 32。 |
| `originalPreviewConcurrency` | `4` | 每个服务同时处理的原图预览任务数，范围为 1 至 8。相同版本和尺寸的请求共用任务，队列优先处理显示图。 |
| `detailRoot` | 省略 | 已发布的主图/SKU/images 树的绝对根目录。未配置时首次 `run` 响亮失败。 |
| `outputFolderLayout` | `relative` | `relative` 按源目录相对路径发布；`flat` 要求设置 `browseFolders`，直接在 `detailRoot` 下按货号或「货号-版本」发布。若另一个源目录会得到相同输出名，生成前拒绝。 |
| `flatOutputSuffix` | `-AI` | `flat` 布局下追加到每个输出目录名末尾的后缀（货号 `XM123` 发布到 `XM123-AI`）；设为空串则保持纯货号。含 `\`、`/`、`:` 会在加载时拒绝。 |
| `uploadFolder` | 省略 | `browseFolders` 中接收浏览器上传原图的目录，按 `<货号>/原图/` 落盘。用于无法挂载共享源盘的 Host；省略时原图只从 `sourceRoot` 读取，也不挂上传路由。 |
| `maxUploadBytes` | `52428800` | 单张上传上限（字节，50 MiB）。 |
| `maxUploadFiles` | `60` | 一批上传最多接受的原图张数。 |
| `mainBackend` | `cloud` | 默认主图路线：cloud 或 comfyui。 |
| `cloudMainModel` | `gpt-image-2-vip` | 云端主图厂商型号。 |
| `cloudMainImageSize` | `gpt-image-2-vip` 为 `2K`，其他型号不设 | 每次新云端主图请求携带的厂商尺寸档（`1K`/`2K`/`4K`）。 |
| `cloudMainQuality` | `gpt-image-2-vip` 为 `medium`，其他型号不设 | 每次新云端主图请求携带的厂商算力档。 |
| `cloudMainOutputSize` | `1440` | 云端主图保存 PNG 的正方形边长（像素）。 |
| `cloudMainFailedTaskRetries` | `2` | 厂商把已接单任务报告为失败后，每张原图最多再提交的新云端任务数；`0` 关闭重试。 |
| `cloudMainFailedTaskRetryDelayMs` | `10000` | 每次此类重试前的等待毫秒数。 |
| `cloudMainPromptVersion` | `cloud-reference-v1` | 持久保存的云端提示词版本。 |
| `cloudMainPrompt / cloudMainHatPrompt` | packaged prompts | 通用商品与帽子精修提示词。 |
| `cloudMainConcurrency` | `2` | 云端主图并发槽数，最大 8。 |
| `cloudMainReferenceMaxEdge` | `2000` | 参考 JPEG 最大边长。 |
| `cloudMainReferenceJpegQuality` | `95` | 参考 JPEG 质量。 |
| `cloudMainSourceVisionMaxTokens` | `256` | 完整商品分类输出预算。 |
| `cloudMainClassificationVersion` | `whole-product-v1` | 原图准入分类的缓存身份。 |
| `skuVisionMaxTokens` | `4096` | 一次多图 SKU 分款的回复 token 预算。 |
| `skuVisionMaxImages` | `60` | 一次比较的原图上限；超限时拒绝，不截取部分原图。 |
| `comfyUrl` | 省略 | ComfyUI 基础 URL。 |
| `comfyTimeoutMs` | `600000` | 单次 ComfyUI 任务预算（毫秒）。 |
| `logoStoreDir` | 已设置 `detailRoot` 时为 `<detailRoot>/.dsh-logo-removal` | 批量去 logo 的原图和结果目录，必须是绝对路径。文件按上传字节保存，不经过附件库压缩。未配置该目录且没有 `detailRoot` 时，页面返回 503。 |
| `logoOutputDir` | 未设置 | 绝对导出根目录；在 `<logoOutputDir>` 内直接保留上传相对路径，后一批次覆盖前一批次的同名相对路径。导出不可用时对应图片失败，本地成品仍保留。 |
| `logoRemovalConcurrency` | `1` | 本进程内同时进行的去 logo 修补数，上限 4。默认串行，因为 LaMa 工作流与正式出图共用同一台 ComfyUI GPU。 |
| `logoSecondsPerImage` | `1` | 本批还没有完成图片时，用来估算耗时的每张秒数。本批已有完成图片后改用实测平均。 |
| `logoMaxImages` | `500` | 一批最多接受的图片张数。超出的图片会被拒绝，页面提示分批上传。 |
| `workflowsDir` | 包内 `workflows/` | ComfyUI 工作流 JSON 目录。运行时读该路径，绝不使用 `process.cwd()`。 |
| `gatewayUrl` | 省略 | Toolbox 网关上 `product_cutout` 的基础 URL。 |
| `gatewayTokenEnv` | `TOOLBOX_TOKEN` | 持有 Toolbox 网关 token 的环境变量。 |
| `gatewayWorkspaceId` | `deepseek-harness` | 每个网关请求随 `x-workbench-workspace-id` 发送的租户 id。 |
| `gatewayUserId` | `product-pipeline` | 每个网关请求随 `x-workbench-user-id` 发送的租户 id。 |
| `templatesDir` | 包内 `templates/` | 按 `workflowId` 索引的模板包目录。运行时读该路径，绝不使用 `process.cwd()`。 |
| `templateNamesFile` | 省略 | 版本 1 JSON 文档的绝对路径，用于重命名模板卡片与选择器货架（仅中文）。每次 `listTemplates` 调用都会重新读取；文件不存在表示没有重命名，格式错误则目录列表失败。从不修改模板包。 |
| `templateReview` | 省略 | Host 私有候选采样，必填 `workflowId`、`campaignId`、`paidLimit` 和 `priorPaidSubmissions`；要求显式隔离根目录。 |
| `shadowsDir` | 包内 `shadows/hat-ps-shadow-v2.5/` | 钉死的标定阴影包。运行时读该路径，绝不使用 `process.cwd()`。包缺失或哈希不匹配时在首次主图合成失败，随后每帧写入 WhiteField V1 字节并记录 `fallbackReason`。 |
| `activeFolders` | `4` | 并发商品文件夹数；上限 4。 |
| `perFolderCutouts` | `6` | 单个文件夹内在飞抠图数；上限 6。 |
| `globalCutouts` | `12` | 跨文件夹在飞抠图数；上限 12。 |
| `paidSlotConcurrency` | `8` | 在飞付费槽数；上限 8。 |
| `paidSlotsEnabled` | `true` | 是否生成付费详情槽。设为 `false` 时即使挂了 `imageGeneration` 供应商也跳过 images 分支，适合无 MONO_IMAGE 凭证的运行。 |
| `testMode` | `false` | 在已解析的输出目录写入 `TEST_RESULT.txt` 并返回成功；不调用 ComfyUI、`product_cutout` 或 `imageGeneration`。仅用于测试。 |
| `timeoutMs` | `3600000` | 整轮预算（毫秒）。覆盖多张 Comfy + 抠图 + 付费槽。不是 Workbench 单张付费槽的 5 分钟。 |
| `angleVisionEnabled` | `true` | 无文件名角度标注时是否调用 DeepSeek 视觉分类。 |
| `angleVisionBaseUrl` | `https://api.deepseek.com` | OpenAI 兼容端点（自动追加 `/chat/completions`）。 |
| `angleVisionModel` | `deepseek-flash` | 主图角度视觉模型。 |
| `angleVisionApiKeyEnv` | `DEEPSEEK_API_KEY` | 存放 DeepSeek API Key 的环境变量名。 |
| `angleVisionMinConfidence` | `0.7` | 视觉置信度低于此值时保留 WhiteField V1。 |
| `angleVisionTimeoutMs` | `30000` | 单帧视觉调用超时（毫秒）。 |
| `angleVisionDisableThinking` | `false` | 在完整商品与帽子部位分类请求中发送 `thinking: {type: "disabled"}`。使用 `deepseek-flash` 等 DeepSeek 推理模型时应开启，否则思考会耗尽 `cloudMainSourceVisionMaxTokens` 而返回空答复。 |
| `angleReferenceRoot` | 省略 | `slot1`–`slot6` 角度参考库根目录（如 `…/测试222`）；设置后启用本地 prototype 匹配。 |
| `anglePrototypeEnabled` | `true` | 是否在视觉分类之前用参考库做 prototype 匹配。 |
| `anglePrototypeMinMargin` | `0.02` | top1 与 top2 原型余弦差距低于此值时改调视觉分类。 |
| `anglePrototypeMinSimilarity` | `0.75` | top1 原型余弦相似度低于此值时改调视觉分类。 |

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

SKU 分款通过冻结的原图视觉分类器比较整组商品原图。帽体底色、logo 颜色、图案、刺绣和文字用于区分款式；光照与拍摄角度变化不算新款。每张原图必须归入一个已识别款式、无法分款的视角或局部特写。看不到区分标记的背面不会新增 SKU。置信度不足、款式差异待确认、原图归属缺失，或代表图没有可用的完整商品预处理结果时，SKU 分支失败并保留已发布目录。任务在每款出一张 SKU 前保存完整分款结果；恢复时复用已有决策与成品。分类器不可用时不会退回按整体颜色分组。

该服务 inject `imageGeneration`、`attachments` 和 `sessions`。缺少前两者的组合不会激活它。可选的 Web 对话 overlay 在 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml)；[product-pipeline-cloud.cordis.yml](../../../examples/web-cordis/product-pipeline-cloud.cordis.yml) 是它面向无共享盘 Host 的上传／下载版本，ComfyUI 与抠图网关经回环隧道访问。

标记 `person: true` 的付费照片页会包含一次人物皮肤提示词“可见毛孔、细微雀斑、毛孔质感、肤色不均”；省略或设为 false 时不追加。内置模板明确标记人物照片，静物和面料细节页不标记。

自动识别出的帽子细节图会再识别部位，按从左到右、从上到下的顺序排为帽檐、正面装饰、后部扣带、帽顶，顶部横幅复用帽顶。识别使用冻结的 `angleVision*` 端点、凭据、置信度阈值与超时，以及 `cloudMainSourceVisionMaxTokens` 和云端参考图设置；每张候选图增加一次已记录的视觉请求。部位缺失或不可靠时，仅细节页失败，需要补充合适原图或明确命名为 `x_1`–`x_4`。手动 `x_N` 保持数字顺序、只取前四张，跳过部位识别。没有自动细节候选时仍可使用完整商品图兜底。

使用业务目录索引和平铺成品布局时，每页只列一次成品目录来判断各货号的发布状态。租户端复核成品访问权限，公共商品索引不记录成品状态。

<a id="model-experience"></a>
## 模型体验

通过 `tool-product-pipeline` 间接使用；内核记录云端与 SKU 分款模型输入，消费者展示会话工具和结果。部分交付会报告成功与失败张数、逐图尝试次数及安全的重试选择，不代表所有所选分支均已完成。

#### KV Cache 影响

每次新的任务分款增加一次多图视觉请求，受 `skuVisionMaxImages` 和 `skuVisionMaxTokens` 限制。云端主图提示词与参考附件属于独立模型输入，Session 保留它们用于重放。所属工具 schema 与完成结果进入对话上下文。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **不进默认 web-app roster，走 overlay 挂载** — `dsh-base` 和 `web-app` 不插入本内核：缺少部署相关的 `sourceRoot` / `detailRoot` / `comfyUrl` / `gatewayUrl` 时首次 `run` 会响亮失败。[Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) 会同时组合本内核与 `ui-product-pipeline`、`tool-product-pipeline`、`tool-video-to-prompt` 包。
- **绝对浏览根按一层目录列出** — `browseRoots` 在已配置品牌之后为每个绝对目录加一行，名称是路径最后一段。点开该行时，`listBrowseRoot` 列出该目录的直接子项。在「商品套图-原图-运营」下，每个子目录是一次商品运行：路径是 `【商品套图-原图-运营】/<货号>`，图片是该文件夹的直接文件，这一行不能再点进去。这一行使用与品牌货号行相同的缩略图、张数、输出状态和下载成品。其他浏览根仍可点开子目录列出其内容，运行不能选中它们。`listCandidates` 不扫描这些目录。成品仍写入 `detailRoot`，目录名跟随 `outputFolderLayout`。
- **用户挂载的输出盘** — Host 进程必须处于能访问该盘的 Windows 登录会话。客户端卸载后，列举或发布会失败；客户端缓存目录不能替代输出根目录。
- **共用一个上传目录** — 上传 Host 的所有操作者都写入同一个 `uploadFolder`，上传已有货号会替换所有人看到的原图，与共享盘一致。上传的原图和已发布成品不会自动清理。
- **GPU 独占只在本 Host 内** — 「WhiteField 先等抠图让路」的锁在本进程内。两个 Host 共用一套 ComfyUI 与抠图网关（例如局域网 Host 加经隧道的云端 Host）时互相看不见，可能在同一张 GPU 上重叠。去 logo 使用同一台 ComfyUI，只受自己的 `logoRemovalConcurrency`（默认 1）约束，不占用 WhiteField 锁。
- **去水印尚未实现** — 只识别左上角固定红色 logo，不会擦除水印。
- **后台工具是独立 Consumer** — 只有组合了 `tool-product-pipeline` 与 `jobs` / `tool-jobs` 时，长任务才进入 agent loop；Remote `start`/`cancel` 仍是非模型路径。
- **无主体库** — 付费槽不传 `modelPairId`。逐页人物母版，或被 `identityFrom` 指定的付费人物页，都可以提供身份参考，但不保证各槽模特一致。
- **不装历史阴影预设** — 内核只加载 `hat-ps-shadow-v2.5`。旧包、候选加载器和 `PRODUCT_MAIN_V2_ENABLED` 留在 Workbench。
- **进程内调度** — 货号与 GPU 上限协调单个 Host。持久任务状态属于商品提供者；多个 Host 不得同时打开同一个商品任务存储。
- **显式切换任务库** — 完成迁移核对并显式切换前，租户 SQLite 任务库保持未启用。恢复需要租户插件和活动数据库；回退要求存在已核对的持久备份。
- **预览缓存由所属存储管理** — 未启用 `unified-storage` 时，编码结果使用 Host 内存和操作系统临时目录，浏览器可私有缓存版本匹配的响应。启用租户权限校验后，模板预览、原图清单和版本匹配的预览图使用私有缓存重新验证。直接读取原图使用 `no-store`。每个去标服务最多保留 32 张 JPEG 预览小图，通过 ETag 重新验证。模板预览在解析路径和文件标识保持不变时复用已校验的摘要。成品清单通过校验实时目录后才复用。
- **阶段耗时走结构化日志** — 每次 `run` 向 `console.info` 写一行 JSON（`kind: product-pipeline.timing`），覆盖预处理、抠图、Comfy 上传/提交/轮询（含 `queueMs`/`runMs`）/下载、白场主图与 SKU、独占锁等待/占用、发布。不进入会话事件或 `job_output`；测试可替换 sink。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

重载 jobs 或 Session 投影时，重新连接现有商品执行器。重载存储时，暂停执行、关闭所属 domain，并在重新打开持久记录后恢复。已归档所属会话的任务直接取消，不再收取厂商结果；归档取消抑制通知并保留可读取结果。

商品任务使用一个持久存储及每提供者一个活动执行器。暂停时保留暂存目录，终态元数据提交后才清理。

`start()` 在调用时复制请求字段，包括参数和重试选择。此后，同一所属 Session 的准入从持久化输入、注册表容量检查到激活依次执行。并发请求因此能看到前一个任务已确认的占额状态；被拒绝的预准入任务保留可查询的稳定任务 ID，并在下一个请求继续前进入终态。

</details>
