---
description: "面向模型的 `product_set` Consumer，封装 `ctx.productPipeline`：以后台 `ctx.jobs` 任务启动一次货号流水线并返回 job id，完成收集交给一次性 `job_output` 调用。"
kind: "package-reference"
---
# @deepseek-ai/dsh-tool-product-pipeline

[English](README.md) | 中文

面向模型的 `product_set` Consumer，封装 `ctx.productPipeline`。它把一次货号流水线作为后台 `ctx.jobs` 任务启动（`kind: product-set`），立即返回 job id；模型应等待会话内完成通知后，再调用一次 `job_output` 收集结果。它通过 product-pipeline overlay（[examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml)）挂载，而非默认 `dsh-web-app` roster，因为它需要 `ctx.productPipeline` 和一个 `ctx.jobs` 控制器。[Web 转正 Agent Note](../../../.agents/notes/implemented/feature/2026-09-03-product-pipeline-promotion.zh.md)记录了该决策。

## 概述

面向模型的 `product_set` Consumer，封装 `ctx.productPipeline`：以 `kind: product-set` 把一次货号流水线作为后台 `ctx.jobs` 任务启动，立即返回 job id。完成收集交由收到会话内完成通知后的一次 `job_output` 调用。`product_set` 无配置项。它属于 release 家族，但通过 product-pipeline overlay 挂载，不在默认 web-app roster 中。 不发布运行时不变式伴生入口；product-pipeline 内核拥有耐久的任务与发布关系。

## 目录

- [工具](#tool)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="tool"></a>
## 工具

| Tool | Args | Behavior |
|---|---|---|
| `product_set` | `range?`（`main-sku` / `images` / `all`）；`relativePath`（必填）；`range?`；`workflowId?`；`onlyMain?`；`retryMain?`；`onlySlots?` | 校验非空相对路径，默认 `workflowId` 为 `hat-62604171-v1`，经 `ctx.jobs` 启动 `ctx.productPipeline.run`，返回 `{ kind: 'background', jobId }`。`range` 选择本次运行产出哪些交付物，并原样转发给内核；它自己的参数描述要求模型遵从用户的选择，并在选择为 `images` 时传入用户指定的确切模板 id。模型须等待作业完成通知后再调用一次 `job_output`，不得轮询或使用 `wait:true`。完成输出是一两句中文短句（已完成，或三次页内重试后仍失败的原因）；只要有任一支路发布成功，后面再附上成品详情目录的 `text` 围栏块。聊天对每个围栏块都渲染复制按钮，运营一键即可打开网络盘，模型被要求原样照抄该块。不含 `recoveryRoot`、暂存路径、槽位清单或逐张主图诊断。 |

`range` 接受 `main-sku`、`images` 或 `all`。工具把操作者选择的模板 ID 与范围原样传给内核，省略时保留旧默认值。启动确认要求模型只回一句短话；完成文本是简短中文摘要加成品目录块，不是恢复目录。内核配置了 `uploadFolder`（`delivery: 'download'`）时，成品落在 Host 自己的磁盘上，于是用一行带内核 ZIP 路由 Markdown 链接的 `成品下载：` 取代目录块，描述也改为要求模型转述这一行。参见[内核的模板与恢复规则](../product-pipeline/README.zh.md#service)。

<a id="config"></a>
## 配置

`product_set` 无配置项。Vendor URL 与商品根目录由 `ctx.productPipeline` 持有。

## Model Experience

### Tool schema

#### What the model sees

生成的 [`product_set` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-product-pipeline)。描述会提示模型在用户说出 `请制作商品套图：<relativePath>` 一类请求时调用本工具，用一句短话确认后收手，等待会话内完成通知，再调用一次 `job_output` 收集结果（禁止忙轮询，禁止 `wait:true`）。失败的详情页在任务内重试；除非用户要求，模型不得为同一次失败再开 `product_set`，也不得提及 `.dsh-images` 或恢复目录；而须把完成文本里的 `成品目录` 围栏块原样照抄到回复末尾，保证路径不经改写地到达聊天。`range` 参数把用户的选择原样带下去，它自身的描述要求在该选择为 `images` 时传入确切的 `workflowId`。 `parameters` 原样传递用户确认的编号、品牌、名称、材质和尺寸，空字符串隐藏对应项目，全空或省略时跳过参数页。模型不得猜测或从历史补全字段。

#### Token effect

工具已注册且未被作用域移除时，每个请求固定消耗 schema 成本。

#### KV Cache effect

schema 不变时前缀可复用。插件 dispose 移除 schema 后，从首个变更的 schema token 起使复用失效。

### Tool result

#### What the model sees

成功启动渲染为 `started background product-set job <id>; wait for the in-session completion notice, then call job_output once. Tell the user one short sentence such as 「开始做了，做好告诉你」. Do not mention staging folders, slot ids, or logs.`。空白 `relativePath` 或缺少 `ctx.jobs` 等失败产生带 `isError` 的 `Error:` 结果。收到完成通知后，`job_output` 返回简短中文摘要，并附上可复制的成品目录块（例如先 `sku-1 套图已完成。`，再一个装着 `detailRoot` 下已发布详情目录的 `text` 围栏）。

#### Token effect

仅保留的启动确认、任务通知或收集到的输出增加 token；压缩前会重发。

#### KV Cache effect

只追加；结果接在可复用请求前缀之后，不使已有 KV-cache 条目失效。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **仅 overlay** — 默认 `dsh-web-app` roster 不插入这一行；product-pipeline overlay 会把它与内核、jobs 控制器一起组合。
- **需要 jobs 控制器** — 后台准入要求同一组合加载 `@deepseek-ai/dsh-jobs` 与 `@deepseek-ai/dsh-tool-jobs`。
- **无阶段进度** — 工具只报告启动确认与终态 job 输出；人可看 `ui-jobs` 的运行时长。内核阶段耗时只写在 Host 日志（`product-pipeline.timing`），不进入模型上下文。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

`product_set` Consumer 刻意保持精简：校验相对路径，经 `ctx.jobs` 委派给 `ctx.productPipeline`，完成收集交给 `job_output`。请与 `dsh-tool-jobs` 的后台任务契约及上述仅 overlay 的组合策略保持同步。

</details>