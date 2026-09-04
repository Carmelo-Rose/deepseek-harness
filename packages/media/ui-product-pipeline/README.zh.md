---
description: "面向 product-pipeline 主机内核的浏览器入口：它挂载内核的 remote contribution，并在输入框工具行加一个商品套图 chip，其货号选择器把商品套图提示填入输入框供 agent 发送。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-pipeline

[English](README.md) | 中文

## 概述

面向 `@deepseek-ai/dsh-product-pipeline` 的浏览器对话入口。它挂载内核生成的 `./remote` contribution，并在输入框工具行（`conversation.input.left`）注册一个「商品套图」入口。取得输入框工具焦点后 chip 展开为聚焦形态，其目标段打开带搜索的货号选择器，数据来自 Remote `listCandidates`。点选文件夹后会把 `请制作商品套图：{relativePath}` 填入输入框草稿（不自动发送），并把货号留在 chip 上以便随时改选，由操作者确认发送后供 agent 调用 `product_set`。

它属于 release 家族，但通过 product-pipeline overlay 挂载，不在默认 `dsh-web-app` roster 中——[Web 转正 Agent Note](../../../.agents/notes/implemented/feature/2026-09-03-product-pipeline-promotion.zh.md)记录了原因。通过 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml) 组合：

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

点击「商品套图」，再打开其货号选择段，用搜索框筛选或点选含 `原图/` 的货号后，输入区填入 `请制作商品套图：{relativePath}`（不自动发送）。列表在浏览器内缓存，再次打开通常立即显示；需要最新目录时点选择器里的刷新控件。进度与结果来自模型可见的 `product_set` 工具与 `job_output`，不再使用专用 Job Conversation Node。Host 上仍保留 `/product-set` 供 headless 排障。 不发布运行时不变式伴生入口；浏览器槽位注册是由 browser client 持有的 effect，该包不贡献任何 Host 事件或数据关系。

## 目录

- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="model-experience"></a>
## 模型体验

本 UI 包无模型面。chip 只把提示写入输入框；模型 schema 与结果由 `@deepseek-ai/dsh-tool-product-pipeline` 提供。

#### KV Cache 影响

无直接效果。用户发送后的消息与其他人工回合一样进入下一次模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- **仅 overlay** — 默认 `dsh-web-app` 与 `dsh-api-remotes` roster 不插入这一行；product-pipeline overlay 会把它与内核一起挂载。
- **候选列举深度** — `listCandidates` 在 `sourceRoot` 下有界遍历并跳过隐藏目录名；过深树可能遗漏货号。
- **列表缓存** — 浏览器只在本页生命周期内缓存；网络盘变更后需点选择器里的刷新控件。
- **无高级过滤 UI** — `onlyMain` / `onlySlots` 重试通过后续对话让 agent 调工具完成，选择器不提供结构化过滤。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

chip 基于共享的 `ModeChip` 原语，自身不保存「模式是否开启」：由 `ctx.conversation.toolFocus` 持有焦点，store 只记住已选货号。chip 文案、提示模板以及刷新行为需与 product-pipeline 内核的 `listCandidates` 约定保持一致；任一侧变化时请同步核对。

</details>