---
description: "面向 product-pipeline 主机内核的 experimental 浏览器入口：它挂载内核的 remote contribution，列出网络盘商品货号，并把商品套图提示填入输入框供 agent 发送。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-ui-product-pipeline

[English](README.md) | 中文

## 概述

面向 `@deepseek-ai/dsh-experimental-product-pipeline` 的 experimental 浏览器对话入口。它挂载内核生成的 `./remote` contribution，保留「商品套图」chip，并通过 Remote `listCandidates` 打开网络盘货号列表。点选文件夹后会把 `请制作商品套图：{relativePath}` 填入输入框草稿（不自动发送），由操作者确认发送后供 agent 调用 `product_set`。

只能通过 [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml) 组合：

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

点击「商品套图」，用搜索框筛选或点选含 `原图/` 的货号后，输入区填入 `请制作商品套图：{relativePath}`（不自动发送）。列表在浏览器内缓存，再次打开通常立即显示；需要最新目录时点「刷新列表」。进度与结果来自模型可见的 `product_set` 工具与 `job_output`，不再使用专用 Job Conversation Node。Host 上仍保留 `/product-set` 供 headless 排障。

## 目录

- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="model-experience"></a>
## 模型体验

本 UI 包无模型面。chip 只把提示写入输入框；模型 schema 与结果由 `@deepseek-ai/dsh-experimental-tool-product-pipeline` 提供。

#### KV Cache 影响

无直接效果。用户发送后的消息与其他人工回合一样进入下一次模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- **仅 overlay** — 本包为 experimental，不在 `dsh-web-app` 与 `dsh-api-remotes` 中。
- **候选列举深度** — `listCandidates` 在 `sourceRoot` 下有界遍历并跳过隐藏目录名；过深树可能遗漏货号。
- **列表缓存** — 浏览器只在本页生命周期内缓存；网络盘变更后需点「刷新列表」。
- **无高级过滤 UI** — `onlyMain` / `onlySlots` 重试通过后续对话让 agent 调工具完成，不再提供结构化 dock。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

chip 文案、提示模板以及「刷新列表」行为需与 product-pipeline 内核的 `listCandidates` 约定保持一致；任一侧变化时请同步核对。

</details>