# Agent Note: 输入框工具行的统一 chip 语法

Status: implemented

[English](2026-08-31-composer-tool-chip-language.md) | 中文

## Problem

`conversation.input.left`此前是一个哑 list slot：每个输入框工具插件往里追加一个自由组件，bar 除了 flexbox 之外什么都不拥有。由此积累了三个后果。

工具行不可扩展。`InputBar.module.css` 的 `.row` 设了 `flex-wrap: wrap`，第四个 chip 就会挤住模型选择器，第五个会把发送键换行到第二行。owner 无法折叠，因为它既不知道有几个 entry，也不知道它们叫什么。

各 chip 不是一套语言。`Image2Chip` 自己长出了分段 pill，带一套 `.pill`/`.segment`/`.rule`/`.exit`；而 `ProductPipelineChip` 是一个连样式表都没有的裸 `<button>`——浏览器默认灰方块，紧挨着 `PermissionSelect` 的 `.trigger` 和 `PlanModeControl` 的 `.chip`。

商品套图面板则是直接坏的。`ProductPipelineDock.module.css` 引用了 `--dsw-alias-bg-l1` 和 `--dsw-alias-label-error`，而 `ui-theme` 两个都没定义。未定义的自定义属性会让整条声明在计算值阶段失效，于是面板背景根本没画出来，底下滚动的会话内容直接透上来。

## Decision

输入框工具行是一块由 bar 拥有的表面，只有一套 chip 语法和一条焦点规则。

**bar 拥有工具行。** `'conversation.input.left'` 改由 `conversation.composer.bar` 声明，不再挂在 `conversation` 外壳下，因此 `InputBar` 自己渲染它；`ConversationRoot` 不再传 `leftItems` 节点。每个 entry **必须**声明 `label`。`apply.ts` 把 slot ledger 投影成一份 `ComposerTool[]` 花名册 store——与 View tabs 已有的 `slots.subscribe` + `ctx.locale.subscribe` 投影同一套写法——并作为 owner currency 交给每个 entry，因为 bar 要在从不挂载这些 entry 的菜单里叫出它们的名字。

**先溢出，后 drill-in。** 未聚焦时，工具行平铺前 `COMPOSER_TOOL_CHIP_LIMIT = 3` 个 entry，其余收进一个「更多 N」菜单。这个上限是工具行旁边的布局常量，不是配置项：它就是输入卡自身宽度在发送键换行之前能承载的数量。

**焦点是「模式是否开启」的唯一真相来源。** `ComposerToolFocusRegistry` 按会话持有一个 `string | null`，插件通过 `ctx.conversation.toolFocus` 访问，bar 通过 inject hook 访问。entry 通过自己的注入面申请或释放焦点；持有期间，工具行借助 `RenderOpts.only` 只渲染该 entry，让这个模式的分段独占行宽。指向未注册工具的焦点读作「无焦点」，因此插件被卸载后不会把工具行困死。

Image2 的 store 去掉了 `active` 字段与 `setActive` action，`ProductPipelineStore` 则整个去掉了 `active`（现在只记 `selectedPath`）。双真相来源正是这团混乱的根因；两个 store 现在只保存模式运行所需的设置。

**只有一个 chip 实现。** `ui-primitives` 里的 `ModeChip` 就是它：空闲态是轮廓单段，聚焦态是 `--dsw-alias-state-business-*` 底色（与 `PlanModeControl` 用 `state-warn-*` 表达「模式激活中」同构）。它的组成部分是带 `kind: 'identity' | 'target' | 'param'` 的 `ModeChip.Segment`、`ModeChip.Back` 与 `ModeChip.Exit`。一个分段是否为菜单触发器，由它是否携带 `expanded` prop 决定——传了它才会出现 chevron 和菜单 ARIA，因此纯动作分段不会误称自己能开菜单。目标段与参数段之间用一条 hairline 分开，因为「这个模式作用在什么上」和「它怎么跑」是两类不同的选择。窄行时先塌参数段文字，再塌目标与身份文字，且只塌带图标的分段；返回与退出永不塌陷，让模式在任何宽度下都留得住出口。

`ModeChip.Back` 自带工具菜单，而不是接一个回调：既然花名册已经在 owner currency 里，每个聚焦 chip 否则都要重写同一个 popover。它之所以存在，是因为完整 drill-in 会隐藏其余 chip——没有它，切换工具就必须先退出。

**商品套图搬到了 chip 上。** 它的目标段打开一个 `Menu`，搜索框放在新增的 `header` 位——`footer` 已存在，`header` 是它对称的孪生。`ProductPipelineDock` 及其 `conversation.input.dock` 注册被删除，这是把透明面板消灭掉，而不是给它重新上色。

**用门禁替掉这一类 bug。** `scripts/verify-client-css-tokens.ts` 断言 `packages/*/*/src/**/*.module.css` 里每个 `var(--dsw-…)` 都能在 `ui-theme` 的样式表或同一张表里找到定义。它拒掉了商品套图的两处引用，外加 `ui-settings-plugins`、`ui-jobs`、`ui-agent-preset`、`ui-chat`、`ui-tool`、`client-ui-agent-team` 里另外七个未定义 token；全部改指到已定义的 token。门禁挂在 `ci-static`、`ci-primary`、`check-all` 与 `hygiene` 的 `client-css-tokens` 叶子上。

## Alternatives considered

**保持平铺列表，把输入卡加宽。** 算上访问、Plan 与模型三个座位，工具行已经吃满了输入卡的宽度预算；加宽是用一个可修的布局问题换一个在窄视口上无解的问题，而且每个插件仍在各造各的 chip。

**工具行横向滚动而不是折叠。** 滚动容器把控件藏在一个没有任何提示的手势后面，而工具行只有 28px 高——没有地方能放一条读得出是滚动条的滚动条。溢出菜单会把被藏起来的东西点名。

**给商品套图 chip 单造一个 popover，而不是加 `Menu.header`。** 那会是输入框里第三个手搓 popover，且下一个插件依然够不着。`footer` 已经存在；补上它的镜像是更小的改动，也正是 AGENTS.md 的对称性规则指向的做法。

**各插件 store 保留 `active`，由 bar 去读。** bar 无法 import 它的注册方——依赖方向是 插件 → `ui-conversation`，从不反向——所以无论如何都需要一个注册表。再保留那个标志，只会把「两个写入方」这一状态原样留下，而它正是当前行为难以推理的原因。

**把 `setFocus` 作为 owner currency 而不是走 inject。** 焦点是针对一个按会话寻址的注册表发起的请求，这正是注入面的用途；owner props 承载的是 bar 已经算好的时点值。花名册与 `focusedId` 因此走 owner currency，而写入不走。

**只修那两个未定义 token，不加门禁。** 同一个 bug 在另外五个包里也存在而无人发现，这恰恰是加门禁的理由，而不是反对它的理由。

**让 `var(--x, fallback)` 也算通过门禁。** 有 fallback 时声明仍然有效，所以这个主张站得住——但它同时也让一个拼错的名字可以永远悄悄地留着。有四处用的 `--dsw-font-mono` 从来就不存在；它们现在指向确实存在的 `--ds-font-family-code`。

## Testing

`InputBar` 覆盖了工具行的各个状态：未超上限时全平铺、超过后出现「更多 N」且菜单选择会夺取焦点、聚焦时只渲染该 entry 并在其 owner share 里带上花名册与焦点、以及未知焦点回落到完整工具行。`ModeChip` 有自己的 spec，覆盖空闲段与菜单段、禁用情形、工具切换与 Escape。商品套图的 spec 端到端驱动选择器——申请焦点、退出、切换工具、筛选、选中、缓存命中、刷新，以及每一种空/失败状态行——loader-composition spec 则断言只剩下一条注册。`verify-client-css-tokens` 自带 spec，证明它会拒掉未定义引用，并接受主题定义与表内定义的 token。

## Consequences

工具行现在会折叠而不是换行，新的输入框工具插件只要带 `label` 注册并调用 `setFocus`，就白拿 chip 语法、溢出行为与工具切换。

`'conversation.input.left'` 的 owner 变了：`ComposerToolOwnerProps` 在 `InputZone` 之上增加 `tools` 与 `focusedId`，entry 必须声明 `label`，且它的父声明移到了 `conversation.composer.bar`（生成的 slot 目录记录了新的 `declaredBy`）。`ComposerBarOwnerProps.leftItems` 已删除。原先自带「已开启」标志的注册方必须去掉它；焦点注册表是权威。

`InputBar` 现在会选取整个 `SessionSnapshot` 来拼工具行的 owner currency，而此前它只读若干字段——bar 的订阅面变宽，换来的是工具行不再由上一层组装。

`ui-settings-plugins` 里那两处以及别处七处未定义 token 的修复会改变渲染：这些声明原本是失效的，现在会真的画出来。每一处都改指到同族里最接近的已定义 token，而不是新造一个值。
