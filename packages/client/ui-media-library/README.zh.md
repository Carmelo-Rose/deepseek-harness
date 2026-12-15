---
description: "浏览器媒体库表面：左侧栏入口背后的整页媒体库管理、模态素材选择器、全应用的上传与收藏提示条、`@` 媒体库引用源，以及其他客户端包读取的可选 `ctx.mediaLibrary` 客户端服务——素材列表、插入与拖拽负载都从这里取。"
kind: package-reference
---
# @deepseek-ai/dsh-client-ui-media-library

[English](README.md) | 中文

## 概述

浏览器的媒体库：由左侧栏入口打开的整页管理器、`shell.overlay` 里的模态素材选择器、上传／去重命中／收藏／移除的提示条，以及 `@` 引用轨上的媒体库来源。它同时提供可选的 `ctx.mediaLibrary` 服务，`video-remake` 等消费方插件从这里读取素材与主体快照、取文件、插入草稿、解析拖拽负载。缓存会在装配时以及每次收到 `media-library/changed` 远端事件后同步最新的个人素材；本包自身不持久化任何素材。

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

在左侧栏选择媒体库入口打开整页管理器：读者在那里浏览个人库、按类型、业务角色、合集或收藏筛选、上传文件、编辑标签与备注，并下载或移除素材。

消费方插件调用 `ctx.mediaLibrary.openPicker(options)` 在同一份素材列表上打开模态选择器，或直接读取 `ctx.mediaLibrary.assets` 与 `ctx.mediaLibrary.subjects` 渲染自己的货架。`registerPanelPickerHandler` 让面板内的媒体库按钮留在该面板而不跳到整页；`registerIntakeHandler` 把选中的素材交给模式自己的草稿接管，而不是写进普通输入框。

媒体库可用时，在输入框键入 `@` 就能把库里的图片和视频作为引用候选搜索；常用与最近两组都来自本包注册的引用源。

在 Web 组合中挂载本插件。所有表面对消费方都是可选的：`ctx.mediaLibrary` 声明为可选，未挂载本包的组合继续使用各自的兜底实现。

-----

<a id="understand-the-implementation"></a>
## 理解实现

| 注册 | 类别 | 职责 |
|---|---|---|
| `main`（key `media-library`） | keyed | 左侧栏入口打开的整页管理器（`MediaLibraryPage`）。 |
| `sidebar.panellist`（`id: 'media-library'`、`order: -10`） | list | 左侧栏入口与图标。 |
| `shell.overlay`（`id: 'media-library.picker'`） | list | 模态素材选择器，由 `ctx.mediaLibrary.openPicker(...)` 打开，读取同一份素材快照。 |
| `shell.overlay`（`id: 'media-library.toast'`） | list | 上传、去重命中、收藏与移除的即时反馈。 |
| `inputTriggers` 来源 | provider | 覆盖库内图片与视频的 `@` 引用源，按常用与最近分组。 |
| `ctx.mediaLibrary` | service | 可选客户端服务：`assets`、`subjects`、`openPicker`、`openPanel`、`openSidebarTab`、`saveAttachment`、`saveFiles`、`fetchFile`、`toggleFavoriteByKey`、`registerPanelPickerHandler`、`registerIntakeHandler`、`insertIntoSession`、`readDragAsset`、`setSessionSlotMode`。 |

`refreshLibraryCache()` 在装配时执行一次，此后每收到 `media-library/changed` 远端事件再执行一次，`openPicker` 也会在渲染前刷新一次。它用一次 `remote.mediaLibrary.list` 调用读取最新的 200 条个人素材，把整份列表放进快照存储，再从中筛出收藏、置顶或带主体角色的图片作为主体列表。刷新期间的远端失败保留上一次快照：选择器仍可用上次读到的内容，需要最新数据的调用方在打开之后重新读取 `assets`。

服务与整页管理器走同一份 Remote，因此本包不保存任何元数据；上传字节交给 Host 的 `remote.mediaLibrary` 路由。拖拽负载携带素材记录，由 `readDragAsset` 交回接收拖放的一方。在支持悬停指针的设备上，视频卡片在指针离开时暂停并复位播放；卸载空闲卡片不会 seek 其中的视频。

-----

图库为屏幕外的卡片保留占位，使用同一个视口观察器加载附近的媒体，并保留键盘焦点。索引或筛选条件变化导致游标失效时，点击刷新即可重新分页。

<a id="further-exploration"></a>
## 进一步探索

- [媒体库 Host 服务](../../media/media-library/README.zh.md) — 本表面背后的持久索引、来源、回填与 HTTP 路由
- [客户端 UI 文案归语言所有](../../../.agents/notes/implemented/architecture/2026-08-23-locale-owned-client-ui-copy.zh.md) — 本表面的文案如何到达 `t` 位置

-----

<a id="model-experience"></a>
## 模型体验

无——本包只在浏览器渲染 Host 的媒体库，不注册工具、提示词或 Session 事件；选中的素材只通过消费方自己的附件动作进入模型。

#### KV Cache 影响

无。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与暂缓事项

- **只缓存一页素材**：快照保留最新的 200 条个人素材，大规模回填完成前打开的选择器可能漏掉更早的素材，直到下一次刷新。
- **主体列表是派生的，不是存储的**：`subjects` 由同一份缓存页筛出，既未收藏、未置顶又不带主体角色的图片在整页里能看到，却不在这里。
- **从 `ui-sidebar-files` 拖拽工作区文件推迟到 Phase 2。**

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 — 点击展开</summary>

`src/client/index.ts` 独占全部注册与快照存储；`src/client/` 下的组件保持纯展示，操作通过注入的 props 或该服务传入。语言键从 `media-library` 命名空间解析；把 `zh` 词典当作键集合的权威来源，其余每个已发布词典都是它的完整镜像，因为 `scripts/locale-dictionary-parity.spec.ts` 会对不对称的词典直接判红，而不是等裸键漏到界面上。

消费方把 `ctx.mediaLibrary` 当作可选服务，并用返回值自己的 disposer 注销注册，因此插件加载顺序无关紧要；`registerPanelPickerHandler` 与 `registerIntakeHandler` 返回的正是其所属 effect 注册用的 disposer。

</details>
