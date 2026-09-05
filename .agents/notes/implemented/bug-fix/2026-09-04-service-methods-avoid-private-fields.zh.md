# Agent Note: Service methods cache in ordinary fields, not JS private fields

Status: implemented

[English](2026-09-04-service-methods-avoid-private-fields.md) | 中文

## Problem

`ConversationController.composerToolRoster()` 把工具行名册缓存在 `#toolRoster` 这个 JS 私有字段里。所有读取名册的浏览器插件都通过注入的服务读取——`ctx.conversation.composerToolRoster()`——而 Cordis 通过可追踪代理分发服务：`createTraceable` 包装每个方法，`createShadowMethod` 把 `this` 重新绑定到实例的影子对象（[vendor/cordis/src/utils.ts](../../../../vendor/cordis/src/utils.ts)）。JS 私有字段按实例自身的品牌标识存取，因此透过该影子对象读取会抛出 `TypeError: Cannot read private member #toolRoster from an object whose class did not declare it`。

这个故障已经影响产品：`ui-image-to-prompt` 与 `ui-product-pipeline` 在浏览器 `apply()` 顶层调用该方法，两个 fiber 因此失败，Web 启动页显示 `Failed to load plugins` 和 `loader fibers failed`。`ui-image2` 在它的 composer-mode 插件里有同样的调用，只是缺陷落地时尚未激活。三处都没被单元测试发现，因为每个测试都用普通对象替换了 `ctx.conversation`。

## Decision

`ConversationController` 改用相邻字段已经在用的 TypeScript `private toolRoster` 缓存名册。TypeScript 的私有性在运行时被擦除，因此该属性位于影子代理转发到的那个实例上，缓存在每个调用上下文中都保持同一份快照。

本仓库的 Cordis 服务类不持有会被服务方法读取的 `#private` 状态。其余 76 个 `extends Service` 类本来就符合这一点；`#toolRoster` 是唯一的例外。

## Alternatives considered

**把名册读取推迟到槽位注入回调里。** 两个失败的插件都在 `apply()` 顶层调用 `composerToolRoster()`，并把快照传进 chip 的 inject face；把调用挪进回调只会为这两个条目掩盖崩溃，同一个陷阱仍留给下一个调用方，而且修不了 `ui-image2`——它的调用形态完全相同。

**在方法内部解包接收者**（读取 `this[symbols.original]` 之后再访问字段）。否决：这会把 Cordis 的代理机制扩散进本来无需了解它的产品代码，而且每个访问私有状态的方法都要重复一遍。

**放弃缓存，每次调用重建名册。** 否决：名册会订阅槽位注册表，每次读取都新建快照会让订阅成倍增加，并破坏持有它的 chip 所依赖的引用相等。

## Consequences

任何插件都能重新拿到输入框工具名册，Web 启动页也能带着 composer tool chips 正常加载。这个类放弃了字段在 JS 层面的私有性强制，换来一个透过 `ctx` 与直接在实例上行为一致的服务面。

`packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` 通过扩展上下文读取名册——与生产路径相同——并断言只有一份缓存快照。该测试对修复前的字段能复现原始 `TypeError`，对当前字段则通过，因此这个回归无法再借由被 mock 的服务悄悄回来。
