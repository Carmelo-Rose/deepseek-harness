# Agent Note: 分层开发检查

Status: implemented

[English](2026-08-21-two-speed-development-checks.md) | 中文

## Problem

每次编辑后都运行 GUI、组装快照、浏览器、文档和 Agent Note 检查，会在设计与可见输出仍在变化时拖慢本地反馈。把所有聚焦证据都推迟到 CI，又会让开发者无法快速发现类型、日志、安全和行为回归。

## Decision

开发与交付使用两种检查速度。手动执行的 `/dsh-check quick` 会运行 `git diff --check`、聚焦的行为测试、改动范围所属包的类型检查，以及所需的局部 lint。它只在显式调用后执行，绝不会在开发结束时自动运行。类型安全、从会话日志重建模型可见输入、安全规则，以及保护当前回归的行为测试继续属于这条本地循环。

本地迭代不要求每次编辑后重复运行 GUI 检查、组装快照、浏览器 e2e、完整构建、文档门禁或 Agent Note 更新。有意保持不稳定的可见输出或设计说明，可以等到足够稳定、适合评审时再完成。

在提交、推送或发起评审前，[dsh-pre-push-checks](../../../skills/dsh-pre-push-checks/SKILL.md) 会根据待交付 diff 选择最小证据集。GUI 变更使用 `test:gui`；组装后的人类可见变更使用所属语义快照；浏览器构建、启动或承载层变更使用 `test:web`；已发布构建面使用相关的 build、hygiene 与构建产物检查；文档与 Agent Note 变更使用适用的文档、配对、格式、链接、预算和空白检查。

交付前必须完成所需的 Agent Note 与产品可见无密钥快照。pre-push 工作流继续负责选择检查，本策略不新增第二套完整本地聚合；CI 继续负责全量覆盖率与平台矩阵。

## Verification

分层规则由[根目录 AGENTS.md](../../../../AGENTS.md)、[dsh-check](../../../skills/dsh-check/SKILL.md)、[客户端规则](../../../../packages/client/AGENTS.md)、[文档规范](../../../../docs/AGENTS.md)、[测试策略](../../../../docs/testing.zh.md)和 [Agent Notes README](../../README.zh.md)共同承载。[GUI 测试体系](../../archived/process/2026-07-20-gui-testing-system.md)记录交付时机；[快速本地 Git 钩子](../../archived/process/2026-07-22-fast-local-git-hooks.md)、[dsh-pre-push-checks](../../../skills/dsh-pre-push-checks/SKILL.md)与[跨 Agent 中立的检查门禁授权](2026-09-15-agent-neutral-check-gate-authorization.zh.md)继续分别负责钩子、证据选择与授权落点。Agent Note 的要求本身仍由[每项实质性变更都必须附带 Agent Note](../../archived/process/2026-07-19-require-agent-notes-for-non-trivial-changes.md)持有。

这项仅涉及文档的策略由 `pnpm run doc-sync` 与 `git diff --check` 验证；只有当待交付 diff 触及 GUI、浏览器、构建或运行时范围时，才选择对应的 GUI、浏览器、构建和运行时测试。

## Alternatives considered

- **每次编辑后运行交付检查。** 不予采纳：可见输出尚未稳定时，宽检查会重复工作，并让快速反馈循环受无关的浏览器、fixture 或文档失败影响。
- **等待 CI 并跳过本地聚焦检查。** 不予采纳：类型、安全、日志重建和行为回归需要一个能在改动范围内失败的近端信号。
- **新增第二套完整本地聚合。** 不予采纳：[dsh-pre-push-checks](../../../skills/dsh-pre-push-checks/SKILL.md) 已经选择最小的待交付证据集，而 CI 负责全量覆盖率与平台矩阵。
- **把所有检查和 Agent Note 都推迟到评审。** 不予采纳：交付会缺少必需的决策依据和产品可见 transcript（文本记录）证据，评审人也会过晚才发现本可避免的失败。

## Consequences

本地开发获得短反馈循环，同时不削弱类型安全、会话日志一致性、安全规则或必要的行为测试。交付阶段则按 diff 可能触及的范围，负责证明组装、浏览器、发布产物和文档相关的更宽检查。

代价是本地工作可以在设计或可见输出变化期间暂时不完整。准备提交、推送和发起评审是完成 Agent Note、无密钥快照及其他按影响面选择的证据的明确节点。
