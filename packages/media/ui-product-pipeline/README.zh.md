---
description: "面向 product-pipeline 主机内核的浏览器入口：它挂载内核的 remote contribution，并在输入框工具行加一个商品套图 chip，其货号选择器把商品套图提示填入输入框供 agent 发送。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-pipeline

[English](README.md) | 中文

## 概述


**商品套图**输入框入口提供可搜索的商品文件夹选择器，以及主图＋SKU（默认）、仅 images、整套三种生成范围。模板段在任何范围下都可用，并把 Host 模板目录按品牌与品类分成一块块货架，默认爱心U（货架顺序中最靠前的一款；商品近景与极简品牌画册排在货架末尾）。菜单项只显示模板名称，不再显示付费／信息页数量。所选模板不服务的范围仍然显示，但置灰并注明原因；选中的模板不服务当前范围时，选择会移到它支持的第一个范围。商品路径、范围、模板名称与 `workflowId` 写入输入草稿；选择不会发送消息或启动付费生成。进度与结果通过 `product_set` 和 `job_output` 返回。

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
- **无重试选择器** — chip 承载了 range 与模板，但 `onlyMain` / `onlySlots` 重试仍通过后续对话让 agent 调工具完成，选择器不提供结构化入口。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

chip 基于共享的 `ModeChip` 原语，自身不保存「模式是否开启」：由 `ctx.conversation.toolFocus` 持有焦点，store 记住已选货号、范围与模板、range 与模板 id。chip 文案、提示模板以及刷新行为需与 product-pipeline 内核的 `listCandidates` 约定保持一致；任一侧变化时请同步核对。模板选择器的文案需与 `listTemplates` 保持一致——它在由模板包品牌与品类标签拼出的货架标题下渲染模板包自带的本地化 `name` 与包内预览图，模板包的付费/信息槽计数与 `description` 留给目录而不进入行内，列表拉取失败时呈现为一行禁用的错误项，而不是空菜单。货架顺序以 Host 为准：选择器在品牌或品类 id 变化处开一个新标题，同一货架内按 Host 返回的先后次序渲染，不自行排序。

不发布运行时不变式伴生入口；浏览器槽位注册是由 browser client 持有的 effect，该包不贡献任何 Host 事件或数据关系。

</details>