# Agent Note: Client slot 报告预算只计作者可控内容

Status: implemented

[English](2026-09-24-client-slot-report-budget-authored-content.md) | 中文

## 问题

客户端 slot 目录为每个声明的 slot 渲染一份报告，`MAX_ENTRY_LINES` 会拒绝任何模型读不完的报告。旧预算把渲染出的每一行都计入：slot 自己的 prose 与 owner share、生成的注册示例、标准 kit 属性、引用的类型名，以及每个已注册 occupant 一行。

这种混合使预算度量的其实是工作区，而不是文档。`tool.call.toolview` 每上线一个 tool view 就多一行 occupant；在 62 行 occupant、15 项标准 kit、10 行示例模板之外只有 29 行作者内容时，它已顶到上限，而它的 prose 只是普通长度。下一个注册进该 slot 的 tool view 就会要求删 prose 来腾地方——而预算自己的理由（owner share 下传子系统、prose 长成手册）两条都不成立。

## 决策

`entryLines` 只统计作者写出的报告内容：slot 的 prose、它的 owner share，以及注册项文档。生成的示例模板、occupant 行、标准 kit 与类型引用被排除，因为它们随工作区增长，而不随 slot 的文档质量变化。`MAX_ENTRY_LINES` 取 60，即 89 个已声明 slot 中最宽作者报告（29 行）的两倍。owner share 这一项保留了自己的信号：下传子系统的 owner 类型仍会超预算，拒绝信息仍同时点名两种跑偏。

## 考虑过的替代方案

**删 toolview 的 prose 直到旧预算通过。** 拒绝：这等于用文档质量给生态增长买单，每加一个 tool view 都要重删一遍。

**收窄 `ToolCallOwnerProps` 让报告变小。** 拒绝作为独立决策。该 slot 把 `ToolResultNode` 与公共 props 作为一个 share 整体下传，正是预算点名的第一种跑偏，但收窄它会波及每个 toolview 注册方、tool-call Chat 节点及其测试。该隐患在此记录；预算不再依赖它。

**抬高 `MAX_ENTRY_LINES`。** 拒绝：只是延后。occupant 列表随每个上线的 tool view 增长，而当初支撑 120 的「最宽 60 行」这个测量将不再说明任何事。

## 影响

预算现在只会因它理由中点名的两种原因失败，并在工作区增长时保持安静。确实很长的报告仍要靠 prose、owner share 或注册项文档挣到行数。

`tool.call.toolview` 仍保留下传子系统规模的 owner share：`ToolCallOwnerProps` 由 `ToolCallCommonProps` 与一个 phase 联合组成，其 `result` 分支携带 `ToolResultNode`。该 slot 的分发决策由[客户端派生工具展示](../../archived/architecture/2026-08-23-client-derived-tool-presentation.md)拥有；本 note 只记录它的 owner share 过大，且收窄推迟到出现第二个信号时。

## 测试

[gen-client-catalog.spec.ts](../../../../scripts/gen-client-catalog.spec.ts) 钉住 prose 跑偏、子系统规模的 owner share 与排除规则：一个带 200 个 occupant 和 200 项标准 kit 的 slot 仍在上限内。