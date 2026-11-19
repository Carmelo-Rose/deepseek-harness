---
description: "面向模型的 recruitment_job、recruitment_match 与 recruitment_report 工具，提供岗位标尺管理、批量简历匹配与 Excel 导出。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-recruitment

[English](README.md) | 中文

## 概述

基于 [`ctx.recruitment`](../recruitment/README.zh.md) 注册三个正交模型工具支撑人事初筛流程。`recruitment_job` 创建、更新、列出、读取和归档版本化岗位标尺；`recruitment_match` 对会话上传附件、工作区简历目录或已有批次执行同步或 `ctx.jobs` 后台匹配；`recruitment_report` 有界读取候选人排行榜、原文逐字引用与电话追问建议，或生成双工作表 `.xlsx` 汇总表供 `present` 交付下载。

## 目录

- [使用本包](#use-this-package)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

启用 [`@deepseek-ai/dsh-recruitment-bundle`](../recruitment-bundle/README.zh.md)，或在 `@deepseek-ai/dsh-recruitment` 与 `@deepseek-ai/dsh-tools` 旁挂载 `@deepseek-ai/dsh-tool-recruitment`。原生工具调用与 PTC `tools.recruitment_*` 共享同一套类型化定义。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxReportBytes` | `32768` | 任意工具返回文本（含截断说明）的最大 UTF-8 字节数。 |

-----

<a id="further-exploration"></a>
## 延伸阅读

[招聘匹配 Bundle](../recruitment-bundle/README.zh.md) · [招聘匹配服务](../recruitment/README.zh.md) · [招聘匹配界面](../ui-recruitment/README.zh.md) · [Present 交付工具](../../deliverables/tool-present/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 工具定义

#### 模型看到的内容

模型接收生成的 [`recruitment_job`、`recruitment_match` 与 `recruitment_report` 工具定义](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-recruitment)。

#### Token 影响

插件启用且未限定范围期间，每次请求产生固定的工具定义 token 开销。

#### KV 缓存影响

三个工具定义不变时前缀稳定；启用、禁用或热重载本插件会从下一步起更新工具声明前缀。

### 工具结果

#### 模型看到的内容

`recruitment_job` 返回结构化岗位摘要与中文标尺详情。`recruitment_match` 返回同步完成的候选人排行榜（`mode: "completed"`）或后台任务回执（`mode: "background"`、`batchId`、`backgroundJobId`），并提示模型等待完成通知而不要轮询 `job_output`。`recruitment_report` 在不传 `batchId` 时列出最近筛选批次，传入 `batchId` 时返回按分档排序的候选人评估、原文引用、电话追问问题及可选的 `.xlsx` 路径。所有返回文本均按 Unicode 码点边界严格限制在 `maxReportBytes` 字节内并标注省略人数。参数违例抛出 `ToolArgsError`（`INVALID_ARGS`），领域错误抛出 `RecruitmentError`（`RECRUITMENT_*`），取消信号原样传播 `AbortError`。`tool/result.meta` 持久化可回放的 `recruitment` 摘要供 Web 排行榜卡片渲染。

#### Token 影响

单次结果严格受 `maxReportBytes` 限制；在上下文压缩前保留于对话历史中。

#### KV 缓存影响

仅追加；工具结果追加在既有请求前缀之后，不会使已有 KV 缓存失效。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **向 Web 交付 `.xlsx` 需配合 `present`**——`recruitment_report` 开启 `exportXlsx: true` 后会将工作簿写入会话工作区并返回路径；如需在对话末尾展示下载卡片，需在同一轮调用 `present`。
- **大批次结果自动截断模型文本**——超出 `maxReportBytes` 的候选人列表会在模型文本末尾省略后续条目，并提示按 `tier`、`minScore` 或 `candidateId` 缩小范围查询。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

基于 `.agents/templates/dsh-tool-plugin` 模板构建；持久化、解析与算分逻辑全部归 `@deepseek-ai/dsh-recruitment` 所有。

</details>
