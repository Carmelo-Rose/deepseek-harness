---
description: "浏览器半边 Image2 表面：generate_image 工具卡、带模板/模型/清晰度/比例/张数分段（精细度嵌在模型悬停菜单里）的组图工具 chip、会话级 `@主体` 引用、结构化双槽、分镜拆分确认，以及任务历史弹窗。"
kind: "package-reference"
---
# @deepseek-ai/dsh-client-ui-image2

[English](README.md) | 中文

## 概述


Image2 的浏览器侧表面：带 key 的 `generate_image` toolview——按提示词命名的批次行、可选择的画廊、直接叠层的继续与下载操作、灯箱——以及当 Host 挂载 `image2` 时的输入框工具 chip、模板轨道、模型与按模型的质量选择器、`@subject` 引用库、结构化双槽位、Send 拦截器、job 会话节点、分镜拆分确认及其已提交拆分节点、历史对话框与反推交接。它只读取 Host 已经拥有的持久工具结果元数据或 Image2 job 快照，绝不猜附件 id。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Web 组合中挂载客户端插件。`generate_image` 工具卡无条件注册；组图工具 chip 与 dock 需要 Host 挂载 `image2` 以及共享的 locale 基础设施。

### 何时选用

当会话需要带模板、模型、清晰度、比例、张数控制（精细度嵌在模型菜单里），带命名的 `@主体` 引用，并持久化任务历史地生成和查看图片时，选择 Image2。聚焦态 chip 在为 Image2 会话取代普通附件 Rail 组合；未组合嵌套插件时，web shell 仍通过工具卡渲染已结算的 `generate_image` 结果。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部 — 点击展开</summary>

| 槽位 | 种类 | 职责 |
|---|---|---|
| `tool.call.toolview`（key `generate_image`） | keyed | 接管 `generate_image` 调用的通用工具行：running/ok/partial/failed/error/stopped 行状态、已落盘附件画廊、失败槽位列表。 |
| `conversation.input.left` | list | 组图工具 chip，基于共享的 `ModeChip` 原语：空闲时是单段；聚焦时带模板目标段、模型段、清晰度段，以及比例与张数段，与共享退出控件，全部在 composer 工具行内。未组合本嵌套插件时不存在（Host 未挂 `image2`）。 |
| `conversation.input.dock` | list | 模板卡片轨（UI 默认比例 `9:16`）、历史弹窗与主体创建面板，在本工具持有输入框焦点期间显示。 |
| `conversation.input.attachments` | chain | `owner.presentation.kind` 为 `structured` 时的结构化双槽；否则走默认轨。 |
| `conversation.chat.node`（key `image2-job`） | keyed | 进行中/已结束的 Image2 任务：提示词批次标题、可选中画廊、图上叠放的圆形直接操作 FAB、软停止。 |
| `conversation.chat.node`（key `image2-split`） | keyed | 一次已提交的分镜拆分：分镜以普通画廊图块呈现，带与生成结果相同的下载、多选与「作为参考图继续生成」操作。 |
| `tool.call.imagePrompt.actions` | list | 「用它生图」：写入 composer 草稿并打开模式；不回填原图。 |

工具卡画廊只读持久化的 `tool/result.meta`（附件引用；绝无 `data:` URL），经 `ctx.conversation.resolveImage` 解析字节。Job Node 回放可忽略的 `image2/job-*` 检查点。「模式是否开启」由 `ctx.conversation.toolFocus` 拥有，不再由本包 store 保存；按会话持久化的 `dsh.image2.mode.v3` 只保存模式运行所需的设置（模板、模型选择、比例、张数）；键名带版本号后缀，是因为这个 store 按整体值持久化、加载时不做合并，形状一变就得让旧键退役，而不是在读出来缺字段之后再打补丁。模式打开时 Send 调用 `remote.image2.generate`，不进入 agent loop。

工具视图在结果完成前显示等待区，明确提示失败和停止状态，并允许展开完整提示词。结果预览保留完整构图，采用请求的画面比例，长图可滚动查看。空闲图块只突出图片本身；桌面悬停或焦点时沿图片右下叠放圆形继续创作与下载操作，粗指针则直接常显相同操作，不设溢出菜单。右下角紧凑选择条保留选中数量与继续创作文字操作，并用仅图标的下载和清除控件减少对结果流的遮挡。单张结果使用最大宽度为 560px 的大预览；多张结果采用两列布局，在窄屏上收为一列。像素尺寸在悬停/焦点时出现；选择复选框在悬停时出现，一旦有任意图块被选中则保持可见。首次使用的模板栏采用紧凑的缩略图入口，并可直接进入历史记录；结构化参考图区域保留上传图片的完整内容。状态更新支持读屏播报，控件提供键盘焦点提示，触屏设备使用更大的点击区域。

### 把拼图拆成分镜

生成出来的图常常是几个画面拼在一张画布上。job 节点里每个已落盘图块（拆分节点里的也一样——分镜自己是拼图时并无不同）在继续创作与下载旁边多一个拆分操作。它打开一个确认层：Host 给出的候选框按裁切顺序编号、直接画在图片本身上，只有读者确认才会真的提交——弹层会说找到了几个分镜、没有找到，或者识别失败；后两种情况下，裁切按钮保持不可用，直到读者自己摆出框来。Esc、点背景、两个关闭控件都能结束它。迟到的答复——读者已经关掉弹层，或在第一张还在识别时点开了第二张——绝不会重新打开或覆盖屏幕上的内容。

识别只提方案，不做决定。确认层画出的每个框都可以改——整体拖动、从任意边或角缩放、删除、新增、按网格重新均分、或改指到选定的输出比例——而被读成"一整张"的图仍然可以手工划分。Host 被告知要切的就是读者确认那一刻框的样子，所以它的 `splitPanels` verb 从不知道有这回事。

已提交的分镜作为独立的 Conversation Node 出现，由 `image2/split` 会话事件重建，而不是依赖本包留下的任何东西，所以刷新后看到的是同一张卡片。工具卡画廊（`generate_image` 的结果）不提供拆分操作：拆分需要 `image2` Remote，而那个表面有意不依赖它。

### 模型、清晰度、精细度与背景

chip 上出现五个模型名——GPT Image 2、GPT Image 2.5、GPT Image 2.5 Flare、GPT Image 2.5 Sunburst、Nano Banana 2——以及一个按模型的清晰度控件（标准 和/或 高清 2K/4K，取决于该模型能力表开放的档位）。厂商变体 id（`-vip`、`-fast`）绝不出现：Host 从 chip 发来的模型 + 清晰度路由解析它们。切换模型时，新模型接受就带上当前清晰度/尺寸，否则回落到该模型默认值。没有独立的精细度控件：鼠标悬停（或键盘聚焦）到接受算力档位的模型行——Flare（`low`/`medium`/`high`）或 Sunburst（`low`/`medium`/`high`/`xhigh`/`max`；厂商已确认，两者都不接受 `auto`）——会在该行上展开一个二级菜单（勾选同时标在模型行和当前生效的档位上），直接点击该行本身仍然直接选中这个模型：目标模型自己的档位列表里还有当前精细度就带过去，否则落到该模型自己的默认档（Flare 默认 `medium`、Sunburst 默认 `high`——这是产品侧的默认值，不是厂商要求），而不是留空。普通的 `gpt-image-2` / `gpt-image-2.5` 全程只用 `auto`（没有可选项），HD 版 `gpt-image-2`（即 VIP 路由）则总是发送 `quality: 'medium'`，因为这是它的厂商路由唯一接受的值。透明背景不是 chip 控件——**透明底图**模板一键强制一个 VIP 路由（`GPT Image 2` 高清 4K）并设 `background: transparent`。复用历史行会恢复该行运行时的模型选择（含这些轴），单槽重试则在 Host 侧重放该行，而不是 chip 当前的设置。

### 比例、张数与它们的图形

比例分段列出本表面与 Host 都接受的五个比例——`1:1`、`3:4`、`9:16`、`4:3`、`16:9`。每一行都以它自己那个标签所指的形状打头：一个按该宽高比绘制的圆角矩形，取自画廊图块尺寸所用的同一张表，所以这份列表在读成文字之前先能被看成图形。分段自身的引导图形用的是当前比例的形状，而不是一个通用图标；窄输入框行把分段文字收起来时，剩下的也正是它。张数分段提供 1、2、4、6、8 张并行生成。

### `@主体` 引用

`ui-image2` 向共享的 `@` 管线注册 `image2-subject` 来源。只有当本 chip 在非结构化模板上持有输入框焦点时它才提供候选——这个事实由 chip 推送进会话的主体注册表，来源和引用 codec 读的都是这张注册表。一个主体就是一张有名字的图片，可以来自上传、已经在参考图栏位上的图片，或本会话最近 12 张生成图；主体库是会话级的（Mono 语义），因此从不持久化，它持有的上传随会话作用域一起释放。

Send 时，拦截器基于 composer 自己看到的这次提交来规划整份请求：栏位附件保持原有顺序，`@主体` 的图片按 chip 在正文中出现的顺序追加，而图片已经在栏位上的主体会复用那个位置，不会重复发送。随后每个主体 occurrence 被改写成它实际占据位置的 `参考图N（名称）`，并追加编号说明；编译后的文本作为 `generationPrompt` 发送，未经改动的草稿仍是展示用的 `prompt`。合并后超过六张会以本地化错误拒绝，而不是静默截断。

主体不会被送到没有东西能编译它的地方：退出 Image2 后，以及在结构化双槽模板下，引用 codec 拒绝序列化，这会让本次提交失败并恢复草稿、保留 chip——一个图片已经悄悄丢失的裸 `@名称` 永远不会进入普通对话。从栏位删除一张参考图时，由它派生的主体和对应 chip 会在同一个动作里一起消失。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [`generate_image` 工具](../../media/tool-generate-image/README.zh.md) — 面向模型的 schema 与 Host 结果契约
- [Image2 模式 Host Remote](../../media/image2-mode/README.zh.md) — `image2` Host Remote 与任务生命周期
- [locale-owned client UI copy](../../../.agents/notes/implemented/architecture/2026-08-23-locale-owned-client-ui-copy.zh.md) — 本表面文案如何接入 `t` 座位

-----

<a id="model-experience"></a>
## 模型体验

无——本包是已落盘工具结果与可忽略 Image2 job 事件之上的浏览器展示层；Host 面由 dsh-tool-generate-image 与 dsh-image2-mode 拥有。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>
- **工具卡以 meta 为唯一事实源**：已落盘结果的 meta 中缺失的图片（窗口截断、畸形条目）不渲染；工具卡绝不回退去猜测附件 id。
- **工具调用没有流式进度**：聊天工具是一次性结算结果；实时槽位状态属于 Image2 job Node。
- **历史是工作区级的**：删除 Session 不会级联清理 Image2 历史行。
- **不做商品套图 / seed / negative / 工具 schema 里的 `templateId`**：模板只在本客户端编译，模型可见的 `generate_image` 工具也不受 composer 的模型、清晰度、精细度与主体控件影响。
- **主体不跨刷新存活**：主体库是会话级的浏览器状态，恢复出来的草稿只保留字面的 `@名称` 文本，不保留它曾经代表的图片；不会伪造已经丢失的关联。
- **已提交的拆分在这里不能撤销**：裁切之前框完全可编辑，但一旦提交，分镜就是普通附件，本插件的任何表面都不提供删除它们的入口。
- **由参考图派生的主体随该图片消失**：一次已提交的发送会清空参考图栏位，从而删除由它派生的主体——上传或历史图片则仍可复用。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

模板应用、草稿序列化与反推交接位于 `src/client` 的 store 与 composer 胶水层，而开启模式是一次输入框工具焦点申请（`setFocus`）；keyed 工具卡与画廊是基于持久化结果元数据的纯展示。locale 键从 `image2` 命名空间解析；保持 `zh` 词典为键集事实来源，`en` 词典为完整镜像。

不发布运行时不变式伴生入口；该插件拥有槽位注册与会话级视图状态，二者由同一批 effect disposer 释放；画廊读取的是 Host 已拥有的持久工具结果元数据或 Image2 job 快照。

</details>
