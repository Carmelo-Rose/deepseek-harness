# Agent Note: Image2 模式 store 形状加字段时让持久化键退役

Status: implemented

[English](2026-09-05-image2-mode-persisted-model-key-bump.md) | 中文

## Problem

`bc14041054`（feat(media): add image2 subject references and model selection）给 `Image2ModeState` 加了一个必需字段 `model: Image2ModelSelection`，但没有改动 store 的 `persist` 键。`dsh-client-store` 的 `attachPersistence` 用 `api.setState(JSON.parse(raw) as T, true)` 加载持久化数据——按整体值替换，从不与 `init()` 合并——这是刻意的设计：zustand persist 中间件的写入路径 `partialize({ ...get() })` 会把原生根类型的 state 炸开（一段持久化的字符串草稿会变成 `{0:'h',1:'e',...}`），所以这套引擎按整体值持久化，也不提供加载时合并的钩子。

任何在这次提交上线之前用过 Image2 模式的浏览器会话，都带着一份形状是旧版 `Image2ModeState`——没有 `model` 字段——的 `dsh.image2.mode.<sessionId>` 记录。重新打开那个会话、再次聚焦 Image2 时，旧数据原样被读入；`Image2Chip` 随后在它的模型 `QuickMenu` 那里读 `model.model`，而 `model` 是 `undefined`，渲染时直接抛错。逐条目的 `SlotErrorBoundary` 会接住这个异常、把那一个 `conversation.input.left` 条目清空，但其余每个 composer 工具 chip 本来就因为自己那条 `focusedId !== null && !active`（另一个工具占着这一行）判断而隐藏了——于是整条工具行看起来就是空的。这个崩溃依赖"这个会话是不是旧会话"，所以复现出来是偶发的，而不是每次必现。

## Decision

把 store 的 `persist` 键升级成 `dsh.image2.mode.v2`。`v1` 那份数据从此再也不会被读取；每个会话都会从 `init()` 重新开始这个模式，而 `init()` 永远带着当前版本的每一个字段。

引擎按整体值持久化的机制不变，也依然刻意不提供"可合并"的承诺（见 `attachPersistence` 自己的注释）。往后无论是 `Image2ModeState` 还是用这套引擎的任何其他 store，只要形状变了，都得照这个办法让旧键退役——没有合并路径可以依赖。

## Alternatives considered

**在 `createImage2Store` 内部把读出来的数据跟 `init()` 做一次合并。** 否决：这套引擎刻意按整体值持久化，就是为了避开 zustand 中间件那个原生类型被破坏的 bug；在这里另开一个临时合并逻辑，等于给一个 store 单独破例，而不是去修（或者清醒地不去修）这个共享契约，而且浅合并也修不了"字段类型变了"这种情况，只能修"字段缺失"。

**在 `Image2Chip` 里加一个运行时兜底（`model ?? IMAGE2_DEFAULT_MODEL`）。** 否决：`model` 在 `Image2ModeState` 里是必需字段，这类边界上应该信任 TypeScript（[AGENTS.md](../../../../AGENTS.md)）；真正需要校验的边界是"读取持久化 JSON"这一步，不是 store 的每一个消费者。

**给 `dsh-client-store` 的持久化引擎加"加载时合并"能力。** 推迟处理，这是个更大、跨越多处的改动：得按 store 逐个开启（有些 store 持久化的是原生根类型的值，根本没法合并），而且目前仓库里还没有别的 store 撞上这个问题。

## Consequences

在 `bc14041054` 之前用过 Image2 模式的会话，下次聚焦时会重新从头开始这个模式——只是丢掉上次选的模板/模型/画幅/张数这些偏好，不涉及任何持久化业务数据——而不再是把整条工具栏渲染搞崩。`packages/client/ui-image2/README.md` 和它的 `.zh.md` 记下了这个带版本号的键以及为什么要带后缀，这样下次往 `Image2ModeState` 加字段时，会是有意识地去升级这个键，而不是重新踩一遍这个坑。
