---
description: "持久化结构化岗位评分标尺、解析多格式简历、核验原文逐字引用、执行确定性算分并导出 Excel 初筛汇总表。"
kind: "package-reference"
---

# @deepseek-ai/dsh-recruitment

[English](README.md) | 中文

## 概述

在 Host 上提供 `ctx.recruitment` 结构化招聘初筛服务。岗位描述（JD）拆解并持久化至 `ctx.storageDomain`，包含硬性门槛、带 0–3 分行为锚点的核心胜任力、加分项与背景关注点。支持解析 TXT、Markdown、Word、ODT、PDF、图片及 ZIP 简历包，按 SHA-256 去重后在单人独立上下文、`temperature: 0` 下逐份评估。校验器强制核对简历原文引用，对缺乏原文支撑的高分自动降级，将简历未提及项转为电话初筛追问而非直接淘汰，将损坏或不可读文件显式标为 `unchecked`（待人工核验），并由确定性代码计算 0–100 总分、推荐分档与双工作表 `.xlsx` 汇总表。

## 目录

- [使用本包](#use-this-package)
- [实现说明](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在插件页启用 [`@deepseek-ai/dsh-recruitment-bundle`](../recruitment-bundle/README.zh.md)，或在 `storage-domain`、`llm`、`jobs`、`fs` 及可选的 `office-kit`、`attachments` 旁挂载 `@deepseek-ai/dsh-recruitment`。部署参数可通过 [`apps/cli/config/examples/recruitment.cordis.yml`](../../../apps/cli/config/examples/recruitment.cordis.yml) 覆盖；完整字段说明见生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-recruitment)。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `candidateConcurrency` | `3` | 单批次内并发执行的候选人独立评估数（`1`–`16`）。 |
| `syncBatchThreshold` | `3` | 同步返回结果的最大简历份数；超过此数量且挂载了 `ctx.jobs` 时自动转为后台任务。 |
| `maxCandidatesPerBatch` | `200` | 单批次允许准入的去重候选人上限。 |
| `maxResumeBytes` | `10485760` | 单份原始简历字节上限，超出时标记为 `unchecked`。 |
| `pdfMinCharsPerPageForTextLayer` | `60` | PDF 每页最低平均提取字符数；低于此阈值视为扫描件并尝试多模态视觉回退。 |
| `maxVisionPagesPerResume` | `6` | 扫描版 PDF 视觉识别时最多渲染的页数。 |
| `strongMatchThreshold` | `75` | `strong_match`（推荐面试）的最低确定性总分（`0`–`100`）。 |
| `potentialMatchThreshold` | `50` | `potential`（待定复核）的最低确定性总分（`0`–`100`），必须低于 `strongMatchThreshold`。 |
| `scoringProvider` | 未设置 | 可选的辅助评分模型提供方标识。 |
| `scoringModel` | 未设置 | 可选的辅助评分模型标识。 |
| `maxReportBytes` | `32768` | 与报告读取端共享的默认 UTF-8 字节上限。 |

-----

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>维护者详情——点击展开</summary>

`recruitmentDomainSpec` 在 `ctx.storageDomain` 上打开 `per-record` 存储域，包含经 Zod 校验的 `jobs` 与 `batches` 两张表。`upsertJob` 在更新岗位时递增 `rubricVersion`；`matchBatch` 在批次记录上冻结 `rubricVersion` 与 `rubricSnapshot`，同时保留每份简历的解析快照，便于人事微调权重后传入原 `batchId` 免重传重评。`verifyQuoteInResume` 在空白与标点归一化后校验原文子串：缺少可核验原文引用的 `level >= 2` 判定自动降为 `1`（无引用时降为 `0`）并置为 `unknown`，缺少明确反向原文引用的 `violated` 硬门槛转为 `unknown` 并生成电话追问项。核心项归一化为 85 分池，加分项上限 15 分。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

[招聘匹配 Bundle](../recruitment-bundle/README.zh.md) · [招聘匹配工具](../tool-recruitment/README.zh.md) · [招聘匹配界面](../ui-recruitment/README.zh.md) · [领域存储](../../storage/storage-domain/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 辅助标尺编译与单人评估请求

#### 模型看到的内容

主对话历史不会直接从本服务接收内容；面向主模型的工具定义与结果归 [`@deepseek-ai/dsh-tool-recruitment`](../tool-recruitment/README.zh.md) 所有。带 `purpose: 'recruitment-scoring'` 与 `temperature: 0` 的辅助 `ctx.llm` 请求分别接收原始 JD 文本（编译标尺）、扫描简历渲染页图像（视觉转写），或固定岗位标尺 JSON 加单份候选人解析文本。活跃 Session 会记录带 `ignorable: true` 的 `plugin:recruitment/scoring-audit` 审计条目，不写入聊天消息。

#### Token 影响

对主会话消息历史产生零直接 token。每次从原始 JD 编译标尺发送一次辅助请求，每份可读简历发送一次独立辅助评估请求（扫描版 PDF 或图片简历走视觉回退时额外增加一次转写请求）。

#### KV 缓存影响

辅助 `ctx.llm` 调用不改动 `Session` 对话历史，因此不影响主对话前缀缓存。同一批次内每份候选人评估请求在候选人简历文本前共享相同的系统提示词与岗位标尺 JSON 前缀。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **Word 与扫描件解析依赖宿主能力**——`.doc`、`.docx`、`.odt` 需要挂载 `ctx.officeKit`，扫描版 PDF 与图片简历还需挂载 `ctx.attachments` 且当前模型路由支持图像输入；缺失时对应候选人标为 `unchecked` 供人工复核，不会中断整批任务。
- **Excel 导出限定在本地工作区**——`exportBatchXlsx` 仅向宿主可直接写入的会话工作目录输出 `.xlsx` 文件；非宿主本地文件系统会拒绝导出但仍可通过对话工具查询排行榜。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
