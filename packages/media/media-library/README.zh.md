---
description: "统一媒体库的 Host 服务（`ctx.mediaLibrary`）：建立在 `attachments/v1` 之上的租户级个人索引、对聊天／图片／视频／翻拍素材的自动入库与启动回填、只读共享目录来源、缩略图缓存、HTTP 内容／上传／ZIP 路由，以及一份 Typert Remote API。"
kind: package-reference
---
# @deepseek-ai/dsh-media-library

[English](README.md) | 中文

## 概述

Host 侧媒体库：建立在 `attachments/v1` 之上的租户级个人索引，加上只读共享目录来源，对外提供 `ctx.mediaLibrary`、对应的 Typert Remote API，以及支持字节区间读取的 HTTP 内容／上传／ZIP 路由。它自动收录聊天、图片、视频与翻拍产生的素材，在启动时回填近期会话，并在字节预算内缓存派生的缩略图。移除只删除索引记录，绝不删除底层附件字节。消费方读取记录并流式取字节；本包自己不会把任何内容送进模型。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Host profile 中挂载本插件，即得到 `ctx.mediaLibrary` 以及浏览器媒体库表面调用的那批 Remote 端点。个人素材按租户存放，共用同一台 Host 的两个租户彼此看不到对方记录。

调用 `ctx.mediaLibrary.registerSource(provider)` 追加一个来源并保留返回的 disposer；`sources()` 报告已注册的来源及各自能力。读取走 `list`、`get`、`browse` 与内容路由；写入走 `saveFromAttachment`、`importFromSource`、`update`、`batchUpdate`、`removeAssets` 与 `toggleFavoriteByKey`。合集由 `listCollections`、`createCollection`、`renameCollection`、`deleteCollection` 管理。

配置里用 `sharedRoots` 开放一棵只读目录树，用 `backfillOnStart` 控制启动回填；`syncNow()` 按需跑同一趟幂等流程。

-----

<a id="understand-the-implementation"></a>
## 理解实现

### 服务接口

- `ctx.mediaLibrary.registerSource(provider)` — 追加一个 `MediaLibrarySource` 提供者并返回 disposer。
- `ctx.mediaLibrary.sources()` — 列出全部已注册来源及其能力。
- `ctx.mediaLibrary.list(query)` — 按筛选、排序与游标分页查询已索引素材。
- `ctx.mediaLibrary.browse(request)` — 浏览只读共享目录来源中的目录与媒体文件。
- `ctx.mediaLibrary.get(request)` — 按来源与 ID 读取单条素材记录。
- `ctx.mediaLibrary.saveFromAttachment(input)` — 在个人库中保存或更新一条已存在的附件引用。
- `ctx.mediaLibrary.importFromSource(input)` — 把只读来源的素材复制进个人库。
- `ctx.mediaLibrary.update(input)` / `batchUpdate(input)` / `remove(input)` — 更新元数据，或从索引移除记录，但不删除底层附件字节。
- `ctx.mediaLibrary.listCollections()` / `createCollection` / `renameCollection` / `deleteCollection` — 管理用户合集。
- `ctx.mediaLibrary.syncNow()` — 触发一次幂等回填。

### 配置

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `sharedRoots` | `[]` | 只读共享目录来源（`{ id, label, path, defaultRole? }`）。 |
| `maxUploadBytes` | `536870912` | 单次上传的字节上限（512 MiB）。 |
| `thumbCacheMaxBytes` | `536870912` | 单租户缩略图缓存的容量上限（512 MiB）。 |
| `thumbMaxEdge` | `360` | 图片网格缩略图的最长边像素。 |
| `videoThumbConcurrency` | `2` | 前台请求与后台预热共用的视频封面提取并发上限。 |
| `videoThumbTimeoutMs` | `30000` | 单次提取视频封面的超时毫秒数。 |
| `ffmpegPath` | `ffmpeg` | ffmpeg 可执行文件名或绝对路径。 |
| `displayMaxEdge` | `1600` | 展示预览的最长边像素。 |
| `defaultPageSize` | `60` | `list` 与 `browse` 的默认分页大小。 |
| `maxPageSize` | `200` | `list` 与 `browse` 的最大分页大小。 |
| `maxTagsPerAsset` | `20` | 单条素材的标签数上限。 |
| `maxTagLength` | `40` | 单个标签的字符上限。 |
| `maxNoteLength` | `1000` | 素材备注的字符上限。 |
| `maxZipItems` | `100` | 一次 ZIP 下载的条目上限。 |
| `maxZipBytes` | `536870912` | 一次 ZIP 下载的合计字节上限。 |
| `backfillOnStart` | `true` | 首次启动是否在后台执行回填。 |
| `backfillMaxSessions` | `200` | 启动回填扫描的最近会话数上限。 |
| `autoIndexChatDocuments` | `false` | 是否自动收录聊天消息里的非媒体文档附件。 |

`PersonalLibrarySource` 持有租户索引：元数据存放在存储根目录，字节留在 `attachments/v1`，同一个文件身份只对应一条内容键，因此重复上传不会重复入库。`ReadonlyDirSource` 遍历配置好的根目录，只返回条目而不复制、不写入。`indexer.ts` 把 Session 事件转成可收录的素材，`applyAutoIndexBatch` 幂等写入一批。`MediaThumbCache` 在 `thumbCacheMaxBytes` 之内派生网格与展示两种变体。

任何改变记录、合集或已注册来源集合的操作都会发出 `media-library/changed`，负载是 `MediaLibraryChangedEvent`：单调递增的 `revision`，以及 `upsert`、`update`、`remove`、`collection`、`backfill`、`sources` 之一的 `reason`。消费方从 Remote 重新拉取而不是信任负载内容，因此漏掉一个事件的代价是一页陈旧数据，而不是丢记录。

-----

视频封面请求 `variant=thumb` 默认最长边为 720 像素，可指定 `edge=720` 或 `edge=1080`。封面等比缩小，不放大，使用 Lanczos 重采样并编码为质量 92 的 WebP。个人库已有视频和新上传视频按从小到大的顺序预热两种尺寸。请安装 ffmpeg 或配置 `ffmpegPath`。提取失败时返回 HTTP 503，客户端可回退到原视频。

个人库默认沿用 `media_library` 存储域。以租户角色挂载 `@deepseek-ai/dsh-unified-storage` 可启用 SQLite 索引读取、限额查询缓存、租户预览目录、公共目录分页及迁移管理。未挂载时沿用原存储域和目录扫描方式。

SQLite 保存租户素材、集合、成员关系、标签、隐藏内容键和会话回填状态。附件本体仍位于 `attachments/v1`。分页使用绑定查询条件的稳定游标，支持包括单字符和双字符在内的子串搜索，利用索引排序和筛选集合，按数据库版本缓存统计值。过期或跨租户游标返回带 `cursorExpired` 的空页，客户端提示用户刷新后再翻页。

共享目录在浏览、解析条目或返回文件内容前调用 `authorizeRoot()`。公共索引直接提供目录和文件元数据，无需逐个打开文件。预览和下载时重新解析配置的根目录，并核实真实路径和文件。索引条目包含从文件身份和时间戳计算的修订值，因此分页无需逐文件读取元数据；缺少修订值的旧条目在刷新前使用旧版列表版本。预览请求会重新授权根目录，并在生成后或返回条件响应前复核当前修订值。授权策略移除根目录后，该来源保持不可用，禁止退回私有目录扫描。

迁移分批复制旧记录，旧存储域继续提供权威数据。存储管理员必须显式验证并切换。验证阶段先同步素材、集合、隐藏键和回填元数据的增删改，再比对完整快照。回退时先将最新 SQLite 记录写回旧存储域，核验通过后才恢复旧存储域的读写。

独立的小型存储域记录切换状态。切换后移除租户存储插件会阻止素材访问，启动该租户前需恢复插件。新建空白 SQLite 文件不能证明回退已完成。

独立只读 SQLite 工作线程处理个人库分页、短子串匹配和计数。每次读取使用同一个已提交版本，Host 返回缓存页前复核版本。图库仅在视口附近挂载交互卡片和视频元数据，保留屏幕外占位和键盘焦点。后续每页最多加载 80 张卡片。

已授权的私有共享目录若无公共索引，仍按文件夹扫描文件系统，尚无持久化的租户目录索引。

已加载页面的图库单元和占位元素保留在 DOM 中以维持滚动位置，仅卸载屏幕外的卡片媒体。服务机延迟尚未测量。

<a id="further-exploration"></a>
## 进一步探索

- [浏览器媒体库表面](../../client/ui-media-library/README.zh.md) — 建立在本服务之上的面板、选择器与客户端缓存快照
- [附件](../../attachment/README.zh.md) — 这些记录所指向的字节存储

-----

<a id="model-experience"></a>
## 模型体验

无——索引只保存附件引用并应答浏览器与 Remote 读取；素材仅在用户自己的附件动作中经由既有附件事件进入模型。

#### KV Cache 影响

无。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与暂缓事项

- 移除不销毁内容（仅索引移除并施加 `dismissed` 抑制）；对无引用 `attachments/v1` 字节的物理回收推迟到 Phase 3。
- `product-pipeline`、`script-cut`、`product-compliance` 与 `team` 的共享读写来源推迟到 Phase 2 与 Phase 3，通过 `registerSource()` 接入。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 — 点击展开</summary>

`src/index.ts` 持有服务与其 Remote 表面；`src/personal-source.ts` 与 `src/readonly-dir-source.ts` 是两个 `MediaLibrarySource` 实现，`src/source.ts` 是新来源必须满足的提供者契约。`src/spec.ts` 以逐记录 JSON 布局声明持久化的 `media_library` 存储域，因此记录字段变更遵循相邻迁移规则，而不是改写已提交的世代。

回填保持幂等：`CURRENT_BACKFILL_VERSION` 让每个租户只跑一趟，`syncNow()` 复用同一条代码路径，`dismissed` 抑制避免用户删除的内容被重新收录。缩略图派生受 `thumbCacheMaxBytes` 约束，容量紧张时按淘汰处理，不会超出该租户的配额。

</details>
