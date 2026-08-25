# Agent Note: Product-pipeline conversation entry

Status: implemented

[English](2026-08-22-product-pipeline-conversation-entry.md) | 中文

## Problem

[商品套图内核](../../proposed/feature/2026-08-22-product-pipeline-kernel.zh.md)可以跑一次 GPU 密集型套图任务，但浏览器对话框无法启动它：要么把 experimental 依赖放进正式 bundle，要么把长任务伪装成模型工具。

## Decision

`@deepseek-ai/dsh-experimental-product-pipeline` 为现有 `ProductPipeline` 服务绑定 `productPipeline` Typert namespace。`start` 校验请求，追加 ignorable `productPipeline/job-start`，在后台启动 `run()`，并立即返回 job id。`cancel` 中止匹配的 live 任务。任务结束时追加一个 ignorable `productPipeline/job-end`，其中包含发布根目录和失败槽计数。fiber dispose 会中止 live controller，并等待后台 tail 结束后才完成。

Host 通过 `ctx.get('commands')` 可选登记 `/product-set <relativePath> [workflowId]`。它接受一个或两个字段；省略第二个字段时使用内置帽子模板，并调用与 Remote 相同的私有启动器。没有 commands 的 headless 组合仍能 load，所有交互入口也共享同一套校验和生命周期。

`@deepseek-ai/dsh-experimental-ui-product-pipeline` 直接挂载生成的 `./remote` contribution，把中文 chip 和结构化 dock 注册到对话输入，并把 start/end 事件折叠成 keyed `product-pipeline-job` Conversation Node。dock 先展示必填相对路径和可选模板，把逗号分隔的主图/详情槽筛选与全主图重跑折叠到需要时再展开的高级选项。session store 的模板字段初始为空；模板留空与单参数 slash 命令会解析为内置 `hat-62604171-v1` 帽子模板。终态卡展示状态、请求摘要、发布根目录和失败槽计数，而不暴露内部 job id。loopback Host 报告 `canOpenPath` 时，卡片通过既有原生打开器调用 `ctx.workspaces.openPath(publishedRoot)`；不可用或远程连接只保留复制路径反馈。它不接入聊天附件，也不暴露模型可见工具。

[examples/web-cordis/product-pipeline.cordis.yml](../../../../examples/web-cordis/product-pipeline.cordis.yml) 是这两个包唯一的 Web 组合。正式 `dsh-web-app` bundle 和 `dsh-api-remotes` 继续独立于 experimental 包图。

## Alternatives considered

**把 Consumer 加入 `dsh-web-app` 或 `dsh-api-remotes`。** 不采用，因为任一正式包都会命名 experimental 依赖，把可选 vendor 工作流变成正式 bundle 的义务。

**把商品套图做成模型工具。** 不采用，因为该任务最长可运行一小时，由用户明确输入发起，而不是由 agent loop 的模型决策发起。

**让 Remote 调用一直等待 `run()` 结束。** 不采用，因为浏览器 RPC 必须快速确认任务已受理；Session event 为 Conversation Node 提供持久的进度边界，不需要 HTTP 轮询。

**让 slash、chip 和 dock 各有启动路径。** 不采用，因为输入校验、live 取消归属和终态事件必须在所有交互 Consumer 中保持一致。

## Consequences

Web 入口需要 `--patch examples/web-cordis/product-pipeline.cordis.yml`，以及商品根目录和 vendor 环境变量。它接受相对商品文件夹和可选 workflow id；目录选择器、附件接入、阶段级进度、`ctx.jobs` 和主体库选择仍未提供。`/product-set` 的确认文本刻意不展示内部 job id，而是引导用户查看持久完成卡。包括未配置根目录或缺少 `原图` 目录在内的 Handler 错误会回显到输入区，不再静默吞掉 slash 命令。远程浏览器或原生能力受限的浏览器无法打开 Host 目录，因而只提供复制路径，而非无效按钮。

实验内核包通过 `./typert` 和 `./remote` 导出生成的 Remote。浏览器包使用该直连 contribution，不经过正式 Remote 选型表。商品套图事件标记为 ignorable，因为它们只服务展示，永不进入模型请求。
