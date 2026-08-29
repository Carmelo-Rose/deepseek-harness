# Agent Note: 意图澄清系统提示插件

Status: implemented

[English](2026-08-29-intent-clarification-prompt.md) | 中文

## Problem

用户请求仍不充分时，模型有时会开始规划或调用有副作用的工具。专用 guard 监听器或工具否决会挡住正当工作；把这段建议埋进 persona 文本则无法独立于其余系统提示部署。

## Decision

`@deepseek-ai/dsh-intent-clarification-prompt` 以 order 30 注册建议性 `policy:intent-clarification` 系统提示段（在 persona 之后、plan 与工具引导之前）。插件只提供建议：没有工具否决、没有 execute 监听器、没有会话事件。`dsh-base` 挂载它，使每个基于 base 的 profile 都继承该段。卸载插件 fiber 时通过 `ctx.effect()` 注销该段。

## Alternatives considered

**用 guard 监听器拒绝意图不足的工具调用。** 否决：意图是否充分不是工具名或参数列表的机械属性，硬拦截会推迟正当工作。

**把文本折进部署 persona。** 否决：persona 是部署选择；这段建议必须保持为可移除插件，并拥有稳定的 section id。

## Consequences

标准 preset 在 plan 与工具段之前看到澄清引导。省略该插件的组合会随 fiber 卸下该段。若以后需要强制执行，应另做 guard。

## Testing

`packages/guard/intent-clarification-prompt/tests/intent-clarification-prompt.spec.ts` 覆盖该段在 persona 与工具引导之间的注册、相对 plan/工具段的顺序，以及插件 fiber 卸载时的注销。
