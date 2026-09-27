---
description: "面向 product-pipeline 主机内核的浏览器入口：它挂载内核的 remote contribution，并在输入框工具行加一个商品套图 chip，其配置面板把商品套图提示填入输入框供 agent 发送。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-pipeline

[English](README.md) | 中文

## 概述

在一个面板中选择货号、生成范围和详情模板，支持放大预览后再选择。确认后填入输入框，供检查并发送。取消保留原有选择与草稿，替换已编辑的草稿需要确认。

## 目录

- [配置商品套图](#configure-a-product-set)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="configure-a-product-set"></a>
## 配置商品套图

**商品套图** chip 只做摘要、不做编辑：点击它会打开一个居中的配置弹窗，集中放置货号、范围与详情模板。范围是「主图＋SKU／详情图／整套」三选一，整套包含主图、SKU 和详情图。正式模板直接展示在「型麦-IT棒球帽」分组；Beta 实验模板默认折叠，点击或编辑已选中的实验模板时展开。模板按品牌与品类分组，每张卡片以缩略图搭配名称，缩略图可放大，当前范围用不了的模板会置灰并说明原因。选择模板不会改变范围，切到模板不支持的范围会清空模板并提示重选。确认只把商品路径、范围、本地化模板名称及 `workflowId` 写入输入草稿，不会发送，chip 只显示「商品套图」，聚焦时恢复为已确认的「货号 · 范围」；再次点击可继续编辑，关闭按钮退出模式但保留已确认选择与草稿。输入框已有内容时，替换前会先确认。进度与结果通过 `product_set` 和 `job_output` 返回。

范围卡片各用一行文字说明产出内容；货号列表独立滚动。放大预览显示在配置面板上方。选择、草稿或模板目录变化会撤销待确认的草稿替换；所需模板加载中或缺失时无法确认。

<a id="model-experience"></a>
## 模型体验

本 UI 包无模型面。chip 只把提示写入输入框；模型 schema 与结果由 `@deepseek-ai/dsh-tool-product-pipeline` 提供。

#### KV Cache 影响

无直接效果。用户发送后的消息与其他人工回合一样进入下一次模型请求。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- **仅 overlay** — 默认 `dsh-web-app` 与 `dsh-api-remotes` roster 不插入这一行；product-pipeline overlay 会把它与内核一起挂载。
- **候选列举深度** — `listCandidates` 在 `sourceRoot` 下有界遍历并跳过隐藏目录名；过深树可能遗漏货号。
- **列表缓存** — 浏览器只在本页生命周期内缓存；网络盘变更后从面板刷新。
- **无重试选择器** — 面板承载了 range 与模板，但 `onlyMain` / `onlySlots` 重试仍通过后续对话让 agent 调工具完成，面板不提供结构化入口。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

chip 基于共享的 `ModeChip` 原语，自身不保存「模式是否开启」：由 `ctx.conversation.toolFocus` 持有焦点，store 记住已选货号、范围与模板 id。面板 portal 到 body 后在视口内居中，因此完整配置会与输入框在视觉上分离；它声明 dialog 语义，并用原生 radio 而不是 `Menu` 原语的方向键与 Tab 仲裁，让范围与模板行表现得和表单一样。面板里的每个值都是待定的：只有确认才会移动 store 与输入框，因此取消、Escape 和点击外部都会恢复上一次确认的状态。草稿保护只比对「本次挂载期间自己写过的原文」——空草稿或仍是自己写的内容就直接覆盖，其余一律先确认，不靠字符串比较去猜用户的修改。chip 文案、提示模板以及刷新行为需与 product-pipeline 内核的 `listCandidates` 约定保持一致；任一侧变化时请同步核对。面板文案需与 `listTemplates` 保持一致——它在由模板包品牌与品类标签拼出的货架标题下渲染模板包自带的本地化 `name`、`description` 与包内预览图，付费/信息槽计数留给目录，列表拉取失败时呈现为可重试的失败态而不是空区块。货架顺序以 Host 为准：面板在品牌或品类 id 变化处开一个新标题，同一货架内按 Host 返回的先后次序渲染，不自行排序。主图＋SKU 不显示模板区块、也不写入模板参数；切到该范围时保留已存模板，因为这条分支根本不读模板。

不发布运行时不变式伴生入口；浏览器槽位注册是由 browser client 持有的 effect，该包不贡献任何 Host 事件或数据关系。

</details>
