# Agent Note: Image2 任务启动将会话标记为已参与

Status: implemented

[English](2026-08-22-image2-job-start-session-engagement.md) | 中文

## 问题

Image2 组图器在不进入 agent 循环的情况下记录 `image2/job-*` 事件。空白会话谓词只识别 `turn/start`，所以带有可见 Image2 任务卡片的会话仍会在列表中隐藏，并且仍可被工作区「新会话」复用。点击「新会话」会重新打开该 Image2 会话，而不是创建空白首页。

## 决策

为会话列表的目的，`image2/job-start` 表示对话已经开始。Host 在 `packages/host/apiproxy/src/api-proxy.ts` 清除 `blank` 并把事件时间记为 `lastPromptAt`。客户端不等这次折叠：`Session.engage()` 会降低 live blank 位和列表行（与首次被接受的 prompt 同一条路径），Image2 `generate` 在等待厂商前调用它，成功的 composer 拦截器也会调用它。mux 上的 `image2/job-start` 仍镜像参与状态和活动。`notifyNow` 在同一轮发布列表 store，避免「新会话」复用该行。

该事件仍是可忽略的 Image2 事件。Host 不伪造 `user/message` 或 `turn/start`，会话事件格式保持不变。相关的[成员关系决策](../../archived/bug-fix/2026-08-05-workspace-blank-session-reuse-membership.md)中的工作区复用规则仍依赖权威的 `blank` 位，不新增 Image2 专用分支。

## 曾考虑的替代方案

**追加伪造的 `user/message` 或 `turn/start`。** 否决：Image2 不运行模型循环，伪造 agent 循环记录会错误描述持久化的会话历史。

**只修改 `connectWorkspace`。** 否决：这会让 Host 摘要、冷会话投影、会话列表排序和 Session 镜像与可见的 Image2 活动不一致。

**等到 `image2/job-end`。** 否决：用户在 `image2/job-start` 时已经发起了可见生成；任务结算前就必须停止复用该会话。

## 后果

Image2 任务会把会话从空白状态转为普通列表状态，并推进活动排序。因此「新会话」会创建或选中真正空白的会话。因为 agent preset 选择本就仅限空白会话，已启动 Image2 的会话也不能再切换 preset。仅含 Image2 的会话继续使用既有的无标题回退，因为标题生成仍只认 `user/message`。

## 测试

`packages/host/apiproxy/tests/api-proxy-blank.spec.ts` 覆盖 Host 的空白判定和最近活动时间。`packages/client/runtime/tests/session.client.spec.ts` 覆盖 `engage()`、历史与实时 `blankBit` 折叠。`packages/client/ui-conversation/tests/service-orchestration.client.spec.ts` 覆盖拦截器成功时的参与标记。`packages/client/runtime/tests/workspaces-service.client.spec.ts` 覆盖从 mux 推导的列表更新，并确认工作区「新会话」会创建新会话而不复用 Image2 会话。
