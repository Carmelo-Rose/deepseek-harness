---
description: "luopan_events 与 luopan_board 的 Web 列表卡片：每行主图加上本轮、上轮与升幅列，供在 product-pipeline overlay 里阅读罗盘结果的用户使用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-ui-tool-luopan

[English](README.md) | 中文

## 概述

这些卡片把罗盘异动或榜单结果变成可读列表：每行展示商品主图、标题、店铺、本轮名次、上轮名次和带符号的升幅，升幅是最醒目的数字；点击缩略图用共享的 `ImageLightbox` 打开原图，多行有图时可用左右键切换。当 product-pipeline overlay 已经挂上 luopan 工具、并且需要有人扫一眼相邻轮次的名次变化、而不想打开通用工具转储时，选择本包。Host 半侧为空；浏览器半侧注册两个 keyed toolview。正式 Web bundle 不依赖这个私有实验包。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把这一行插进与 `@deepseek-ai/dsh-experimental-tool-luopan` 相同的 overlay。Web Client loader 挂载 `/client` export；root Host export 不执行行为，本包也没有用户配置字段。

### 何时选择它

在 product-pipeline Web overlay 上选择本包，让 `luopan_events` 与 `luopan_board` 的结果按行列表渲染。没有它时，这些调用回退到通用工具行，正文仍是文本，持久图片堆在正文后面。从不展示 Web 卡片的 headless 和其他 profile 不需要本包。

### 最小配置

```yaml
- id: ui-tool-luopan
  name: '@deepseek-ai/dsh-experimental-ui-tool-luopan'
```

本包不声明任何配置字段。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

Host 工具把 `list` 和 `images` 持久化在 `tool/result.meta` 上。本包从不 import 那个 Host 包：卡片在本地重新解析这条 wire 值，丢掉畸形行，并在信封缺失时回退到结果文本。它注册 `tool.call.toolview` 的 `luopan_events` 与 `luopan_board` 两个 key，并且不声明 `tool.call.images`，因为该子槽已由 `read_image` 拥有。

| 文件 | 职责 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | locale 词典与两个 keyed toolview |
| [`src/client/LuopanListRow.tsx`](src/client/LuopanListRow.tsx) | 页头、列、缩略图与带符号升幅 |
| [`src/client/list-card-model.ts`](src/client/list-card-model.ts) | 对 `result.meta` 的防御性解析 |
| [`src/index.ts`](src/index.ts) | 空的 Host 入口 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [luopan 工具](../tool-luopan/README.zh.md) — 这些卡片所渲染的 Host 查询与持久列表元数据。
- [Product-pipeline overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) — 同时挂载这两个包的 Web 组合。
- [添加一个工具](../../../docs/cookbook/adding-a-tool.zh.md) — keyed `tool.call.toolview` 注册。
- [实验包](../README.zh.md) — 孵化状态与发布策略。

-----

<a id="model-experience"></a>
## 模型体验

无直接影响，因为该浏览器列表卡片不注册面向模型的 schema 或结果。

#### KV Cache 影响

无直接影响；面向模型的工具与文本由 `@deepseek-ai/dsh-experimental-tool-luopan` 拥有。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅 overlay** — 默认 `dsh-web-app` roster 不插入这一行；product-pipeline overlay 会把它与 luopan 工具一起挂载。
- **只覆盖异动与榜单** — `luopan_runs` 与 `luopan_product` 仍使用通用工具行。
- **下载的是原图** — Host 存储 CDN 原图；卡片按 48px 缩略图显示，点击缩略图用 `ImageLightbox` 读 `original` 变体放大，多图时左右切换。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

不发布运行时不变式伴生入口；浏览器槽位注册是由 browser client 持有的 effect，该包不贡献任何 Host 事件或数据关系。

</details>
