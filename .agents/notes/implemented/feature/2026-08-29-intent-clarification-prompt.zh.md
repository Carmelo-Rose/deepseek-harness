# Agent Note: 意图澄清系统提示词插件

Status: implemented

[English](2026-08-29-intent-clarification-prompt.md) | 中文

## Problem

模型有时会在用户意图不明时直接执行，导致意外副作用或对用户需求的错误假设。硬守卫无法判断对话信息是否充分，而 agent loop 此前也没有常驻信号，让歧义请求在副作用工具运行前先得到澄清。

## Decision

`@deepseek-ai/dsh-intent-clarification-prompt` 注册一个 `policy:intent-clarification` 系统提示词段，顺序 30——位于部署人格（0）之后、规划提示（50）与工具段（100+）之前——使指导在规划或执行前就到达模型。该段列出意图不足的情形及处理方式。插件只是建议性的：无工具否决、无 guard listener、无 session event；卸载通过 `ctx.effect()` 的生成器完成，卸载 fiber 即移除该段。它经由共享的 `dsh-base` bundle 挂载，标准 preset 因此继承该策略。

## Alternatives considered

**用 guard listener 或工具否决来强制澄清。** 否决：硬拦截需要对话状态来判定歧义，并可能误伤合法的直接请求；建议性的系统提示词段保持 loop 非阻塞。

**把指导做成 guard 管辖、事件通知式的提示。** 否决：该指导必须在规划之前送达，而 session event 只会增加模型可见日志噪音，并不会改进请求。

## Consequences

每个基于 base 挂载的 preset 都会在规划与工具段之前携带澄清指导。插件不增加 guard listener、session event 与持久化状态；若建议模型被证明不足，硬拦截仍是独立的 guard 决策。单元测试固定该段相对人格/规划/工具段的顺序，以及 fiber 卸载时的清理行为。