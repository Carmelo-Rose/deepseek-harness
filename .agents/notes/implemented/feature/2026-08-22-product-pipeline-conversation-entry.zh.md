# Agent Note: Product-pipeline conversation entry

Status: implemented

[English](2026-08-22-product-pipeline-conversation-entry.md) | 中文

## Problem

[商品套图内核](../../proposed/feature/2026-08-22-product-pipeline-kernel.zh.md)可以跑一次 GPU 密集型套图任务，但浏览器对话框无法启动它：要么把 experimental 依赖放进正式 bundle，要么把长任务伪装成模型工具。

## Decision

`@deepseek-ai/dsh-experimental-product-pipeline` 为现有 `ProductPipeline` 服务绑定 `productPipeline` Typert namespace。`start` 校验请求，追加 ignorable `productPipeline/job-start`，在后台启动 `run()`，并立即返回 job id。`cancel` 中止匹配的 live 任务。任务结束时追加一个 ignorable `productPipeline/job-end`，其中包含发布根目录和失败槽计数。fiber dispose 会中止 live controller，并等待后台 tail 结束后才完成。

Host 通过 `ctx.get('commands')` 可选登记 `/product-set <relativePath> [workflowId]`。它接受一个或两个字段；省略第二个字段时使用内置帽子模板，并调用与 Remote 相同的私有启动器。没有 commands 的 headless 组合仍能 load，所有交互入口也共享同一套校验和生命周期。

Host 可选登记 `/product-set`，并暴露 Remote `start`/`cancel` 以及 ignorable 任务事件给非 Web 调用方。原先的 Web Chip 拦截、结构化过滤 dock 与 `product-pipeline-job` Conversation Node 路径，由[工具化与 chip 提示决策](2026-08-26-product-pipeline-agent-tool.zh.md)取代。

[apps/cli/config/examples/product-pipeline/web.cordis.yml](../../../../apps/cli/config/examples/product-pipeline/web.cordis.yml) 仍是这些 experimental 包的 Web 组合入口。正式 `dsh-web-app` bundle 和 `dsh-api-remotes` 继续独立于 experimental 包图。

## Alternatives considered

**把 Consumer 加入 `dsh-web-app` 或 `dsh-api-remotes`。** 不采用，因为任一正式包都会命名 experimental 依赖，把可选 vendor 工作流变成正式 bundle 的义务。

**在本交付中把商品套图做成模型工具。** 此处不采用，因为首版 Web 入口优先提供不经 agent loop 的显式人工 Remote 启动。该否决已被后续[工具化决策](2026-08-26-product-pipeline-agent-tool.zh.md)取代：后者增加后台 `product_set` 工具，并把人工选文件夹写成普通用户消息。

**让 Remote 调用一直等待 `run()` 结束。** 不采用，因为浏览器 RPC 必须快速确认任务已受理；Session event 为 Conversation Node 提供持久的进度边界，不需要 HTTP 轮询。

**让 slash、chip 和 dock 各有启动路径。** 不采用，因为输入校验、live 取消归属和终态事件必须在所有交互 Consumer 中保持一致。

## Consequences

Slash 与 Remote `start`/`cancel` 仍需要 `--patch` overlay 以及商品根目录和 vendor 环境变量。`/product-set` 的确认文本刻意不展示内部 job id。包括未配置根目录或缺少 `原图` 目录在内的 Handler 错误会回显到输入区，不再静默吞掉 slash 命令。

实验内核包通过 `./typert` 和 `./remote` 导出生成的 Remote。商品套图任务事件对仅展示的 Remote/slash 调用方仍为 ignorable；工具化路径改为记录模型可见的 tool 与 job 表面。
