# Agent Note: Image2 subject references and model selection

Status: implemented

[English](2026-09-04-image2-subject-references-and-model-selection.md) | 中文

## Problem

Image2 组图器只有一个隐含的模型和一个隐含的分辨率。想要更高保真的输出、或换一个厂商家族的用户，两件事都无从表达；而且一次运行留下的历史两者都没有记录——所以单槽重试没法诚实地声称自己在重跑同一件事。

参考图还有第二个更尖锐的问题。Image2 最多接受六张参考图，但提示词只能按位置指代它们："参考图2" 指的是当时恰好排在第二的那张，而重排或删除一张附件会悄悄改变整句话的含义。没有办法按名字说"这顶帽子"，也没有办法在一个会话里跨多条提示词复用一张图片而不重新挂载、重新数位置。

## Decision

两项能力落在现有的 Image2 表面上。不新增包，不改动模型可见的 `generate_image` 工具，也不改动 product pipeline。

### 可见模型，一个清晰度控件

组图 chip 上在标准/高清控件旁显示模型名字；厂商变体 id 从不露出。映射由 `packages/media/image2-mode/src/types.ts` 拥有，形式是一个判别联合加 `resolveImage2Model`。该表面在 [Trim Image2 to two models and 4K-only HD](../simplification/2026-09-05-image2-trim-models-and-hd-sizes.zh.md) 中被精简为两个模型、高清只有 4K；当前路由为：

| UI 模型 | 清晰度 | 厂商 `model` | `imageSize` |
|---|---|---|---|
| GPT Image 2 | 标准 | `gpt-image-2` | 省略 |
| GPT Image 2 | 高清 4K | `gpt-image-2-vip` | `4K`（以像素尺寸发送）|
| Nano Banana 2 | 标准 | `nano-banana-fast` | 省略 |
| Nano Banana 2 | 高清 4K | `nano-banana-2` | `4K` |

两个模型都支持任一清晰度，所以判别联合的标准分支直接写模型选择，`isImage2ModelSelection` 在 Remote 边界上再校验一次这个组合。切换规则位于 `packages/client/ui-image2/src/client/models.ts`：换模型会把当前清晰度带过去，换清晰度则在标准 ⇄ 高清 4K 之间切换。Image2 的默认值是 GPT Image 2 标准。

内核只多了一个可选字段。`ImageGenerationRequest.imageSize`（`1K` / `2K` / `4K`——内核仍接受全部三个，尽管 Image2 现在只要 `4K`）只在存在时写入厂商请求体——正是这次省略选中了厂商的默认分辨率，所以没有可发送的"标准"值——终态快照会回显实际发送的模型，高清运行还会回显请求的尺寸。

### 会话级 `@主体` 引用

`ui-image2` 向共享的 `@` 管线（`ui-input-trigger`）注册 `image2-subject` 来源。一个主体就是一张有名字的图片，可以来自上传、已经在参考图栏位上的图片，或本会话最近 12 张生成图。主体库是会话级的，沿用 Mono 的语义：`Image2SubjectRegistry` 随会话作用域诞生、随它消亡，从不持久化。

**可用性由 chip 拥有。** chip 从自己的焦点和模板状态出发，把 `undefined` / `'structured'` / `'inactive'` 推送进注册表；候选来源和引用 codec 只读这一个事实。于是普通对话里的 `@` 完全不受影响，结构化双槽模板则根本不提供主体。

**序列化是拒绝点。** 退出 Image2 之后——或在结构化模板下——仍留在草稿里的主体 chip 不能被发送：它的图片会消失，而模型只会收到一个裸 `@名称`。codec 选择拒绝，这会让本次提交失败并恢复草稿、保留 chip。这也是拒绝原因存放在注册表而不是某个 React 组件里的原因：codec 没有会话上下文，只有一个引用 id。

**提交是被规划出来的，不是补丁出来的。** `ComposerSubmitRequest` 现在除了序列化后的 `text`，还携带 composer 自己看到的这次提交：`draftText`（序列化之前的剪贴板投影）与 `references`（每个 occurrence 的来源、ref、跨度和序列化后的模型形态）。`planImage2Submission` 用它一趟完成图片合并与提示词改写——栏位附件按 composer 顺序，`@主体` 的图片按 chip 出现顺序追加，已经挂载的主体复用那个位置而不是重复发送同一张图。随后每个主体 occurrence 被改写成它实际占据位置的 `参考图N（名称）`，追加编号说明；编译后的文本作为 `generationPrompt` 发送，未经改动的草稿仍是展示用的 `prompt`。合并后超过六张会以本地化错误拒绝，而不是静默截断。

**chip 与它的图片同生共死。** `SessionInput.removeReferences(match)` 让引用的 owner 删掉自己的 chip；Image2 chip 监视参考图栏位，某张图片离开栏位时，由它派生的主体和对应 chip 在同一个动作里一起消失。一次已提交的发送会走同一条路径清空栏位，因此由参考图派生的主体不会活得比它背后的图片更久。

`ReferenceInsert`、`Occurrence`、Lexical chip 节点与 `InputTriggerCandidate` 都新增了可选的 `thumbnailUrl`；存在时它在菜单行和行内 chip 中取代领域图形，让主体看起来就是它所代表的东西。

### 耐久与线上形态

`Image2GenerateRequest` 新增可选的 `generationPrompt` 与 `model`。`Image2JobEventData` 也以可选字段新增两者，因此本次改动之前写下的 `image2/job-*` 事件仍可回放，`SESSION_FORMAT_VERSION` 保持 `0`。`Image2JobSnapshot` 新增可选的 `imageSize`。

历史行新增来源 `sessionId`、编译后的 `generationPrompt` 与 `model` 选择，`image2_history` storage-domain 升到版本 1 且不声明 `compatibleVersions`——预发布策略：版本 0 的介质会被拒绝，而不是迁移。`retrySlot` 重放该行（它的 generation prompt、模型、分辨率与参考图），而不是 composer 当前的设置，所以重跑网格里的缺口用的是生成这张网格的配方。主体面板只读 `sessionId` 与当前会话匹配的行。

## Alternatives considered

**直接暴露厂商模型 id。** 否决：`gpt-image-2-vip` 和 `nano-banana-fast` 是计费与路由细节。在用户实际上只在三个家族和一个清晰度轴之间做选择时列出五六个名字，只会让菜单更长、选择更难，还把 UI 焊死在一套不属于我们的命名上。

**用 `quality: 'standard' | 'hd'` 加一个可自由组合的独立尺寸字段。** 否决：那会让 `nano-banana-pro` + 标准变得可构造，于是每一个消费方都得记得去拒绝它。判别联合让非法组合根本无法表示，Remote 上的检查则只是给线上数据留的保险。

**标准运行时发送 `imageSize: 'standard'`。** 否决：厂商是靠该字段的**缺席**来选择默认分辨率的。为一个我们不控制的 API 编造一个值发过去，只是猜测。

**跨会话持久化的主体库。** 本次否决：主体持有浏览器 object URL 和未发送的草稿图片，两者都撑不过一次刷新，所以持久化意味着要把每一张主体图片都在 Host 侧准入并存储。那是关于耐久用户资产的、大得多的一个决定。会话作用域也正是 Mono 自己的语义，而本表面正是拿它来对标的。因此重新加载后的草稿只保留字面的 `@名称` 而没有图片——这是刻意的，而不是伪造一段已经不存在的关联。

**让 codec 把残留主体序列化成普通 `@名称`。** 否决：那等于给模型一个它永远收不到的图片引用。让提交失败并保留 chip 更响亮、也可恢复；静默降级两者都不是。

**通过反解序列化后的 `text` 来编译提示词。** 否决：`@名称` 就是普通文本，用户恰好也打了同样字样时，同一个主体会被改写两次或一次都不改。把 occurrence 跨度经 `ComposerSubmitRequest` 传下来让改写变得精确，而同一份信息也让未来任何 composer 模式都能按自己的方式编译引用。

**把主体面板的开关状态放进 `dsh.image2.mode` store。** 否决：`@` 菜单是在 React 之外打开面板的，在那里访问 store 意味着在同一个持久化 key 下创建第二个实例——那会污染已持久化的模式设置。这个开关放在来源本来就持有的会话注册表上。

**为 `@主体` 新建一个包。** 否决：主体在 Image2 之外没有意义——它的可用性、编译与拒绝全都依赖 Image2 的焦点和模板。一个独立的包会导出一个恰好只有一个合法消费方的能力。

## Consequences

Image2 UI 现在多了一条需要在历史复用和重试之间保持诚实的状态轴，代价换来的是一份明确的记录：每次运行都存下它究竟被要求做什么。重试因此可精确复现；在这次改动之前，它悄悄借用的是 composer 当前的说法。

`ComposerSubmitRequest` 新增了两个必填字段，因此每个拦截器和每个构造它的测试都必须提供它们；`defaultSink` 新增了一个可选的尾部投影参数。`SessionInput` 新增了 `removeReferences`，`IConversation` 现在发布 `draftImages`，让 composer 模式能读到不属于自己的参考图栏位。

已有的 `image2_history` 介质在删除之前会在打开时被拒绝——这在预发布策略下被接受，也正是这里提升域版本、而不是让行结构新增可选字段的原因。

主体带来一个刻意的不对称：上传或历史图片在整个会话内都可复用，而由参考图派生的主体在那张图片离开栏位时消失——包括一次会清空栏位的已提交发送。要让参考图派生的主体存活，就意味着注册表要为每一张这样的图片自留一份副本，那是比本次改动愿意承担的更大的生命周期。

`ui-image2` 现在在 client inject 列表和 workspace 依赖里依赖 `ui-input-trigger`。模型可见的 `generate_image` 工具、它的 schema 以及 product pipeline 都未改动：这里的一切对模型都不可见。

## Testing

`packages/media/image-generation/tests/image-generation.spec.ts` 覆盖高清请求体字段、标准模式的省略与被拒绝的尺寸。`packages/media/image2-mode/tests/image2-mode.spec.ts` 覆盖合法路由、一个被拒绝的非法组合、事件与历史上记录的提示词与模型，以及重放该行的重试。`packages/client/ui-image2/tests/subjects.client.spec.ts` 覆盖切换规则、注册表生命周期、提交规划（编号、去重、上限）以及来源的门控与拒绝；`composer-subjects.client.spec.tsx` 用真实的插件接线驱动同样的路径；`subject-panel.client.spec.tsx` 覆盖三种图片来源。`packages/client/ui-conversation` 覆盖 chip 节点、occurrence 与视图上的缩略图、`removeReferences` 以及 sink 投影；`packages/client/ui-input-trigger` 覆盖带缩略图的候选行。

## Related

- [generate_image 与 Image2 模式](2026-08-21-generate-image-and-image2-mode.zh.md) —— 本次扩展所基于的表面
- [Trim Image2 to two models and 4K-only HD](../simplification/2026-09-05-image2-trim-models-and-hd-sizes.zh.md) —— 精简本次引入的模型/清晰度表面，并修正 `gpt-image-2-vip` 的厂商编码
