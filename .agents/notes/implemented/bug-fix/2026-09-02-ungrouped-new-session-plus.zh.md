# Agent Note: 未分组新建会话操作创建 scratch Session

Status: implemented

[English](2026-09-02-ungrouped-new-session-plus.md) | 中文

## 问题

侧边栏「未分组」的 `+` 会渲染出可访问的新建会话按钮，但其处理器只为有 Workspace 支撑的分组启动 Session。因此点击后没有任何动作，而在 Workspace 选择器中选择「不使用 Workspace」却可以进入 scratch 会话流程。

## 决策

「未分组」分组的 `+` 会展开该分组并调用 `startScratchSession()`；真实 Workspace 分组的 `+` 继续调用 `startSession(workspaceId)`。scratch 操作会在所有 Workspace 之外创建并打开 Session，与现有的「不使用 Workspace」明确选择保持一致。

## 曾考虑的替代方案

**无 id 调用 `startSession()`。** 否决：该方法有意继承当前或最近的 Workspace，无法保留「未分组」操作的无 Workspace 语义。

**先打开 Workspace 选择器。** 否决：「未分组」操作已经表达了目标位置，经过选择器会增加选择步骤，也不能直接创建所需的 scratch Session。

## 后果

用户可以直接从「未分组」分组创建无 Workspace 的 Session。Session Controller 投影刷新后，新会话会出现在「未分组」列表中。Workspace 创建、选择器行为、wire 消息和持久化格式均保持不变。

## 测试

`packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx` 验证「未分组」的 `+` 会调用 `startScratchSession()`，且不会调用继承 Workspace 的 `startSession()`。
