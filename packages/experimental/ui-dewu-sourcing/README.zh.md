---
description: "Web composer and catalog-result cards for preparing 1688 sourcing requests."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-ui-dewu-sourcing

[English](README.md) | 中文

## 概述

这个实验性 Web 插件在会话输入框中增加一个**1688 筛款** chip，并为 `alibaba_catalog` 结果增加品类选择卡。chip 识别可编辑草稿里的 1688 店铺、目录和商品详情链接，不展示空商品数量或尚未选择品类的数量。请求仍由普通会话路径发送；`@deepseek-ai/dsh-experimental-tool-dewu-sourcing` 负责品类发现、后台 Jobs 与报告。

本包不发布 runtime invariant companion；它只拥有两个可释放的浏览器 slot 注册，不拥有 Host 事件或可变数据关系。只有具备得物筛款工具及其局域网桥接依赖的部署才应组合本包。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

在 Web 客户端中把本包与 `@deepseek-ai/dsh-experimental-tool-dewu-sourcing` 一起挂载。[`examples/web-cordis/product-pipeline.cordis.yml`](../../../examples/web-cordis/product-pipeline.cordis.yml) 示例同时包含两者。

聚焦后的 chip 接受任意多行可编辑文本。host 为 `1688.com` 或其子域的 URL 会被视为店铺或目录来源；路径以 `/offer/<数字 id>.html` 结尾的 URL 例外，它会按商品 id 规范化和去重。其他 HTTP URL 保留在草稿中，并在来源菜单里显示为不支持。校验使用发送时捕获的模式和提交文本：之后进入筛款不会校验更早的普通对话或反推请求，退出也不会跳过已提交筛款请求的校验。

Agent 未传品类调用 `alibaba_catalog` 后，持久化的品类元数据会渲染成选择卡，列出工具返回的品类。选择品类后才显示 3、5、10、20 款；点击**开始筛款**会写入并发送一条普通后续消息。该卡不会从浏览器直接调用 Host 工具。商品详情链接走普通筛款路径，不需要选择品类。

<a id="model-experience"></a>
## 模型体验

Indirectly，通过普通会话输入；由 Agent 选择 `dewu_sourcing_run` 并负责执行。

#### KV Cache 影响

用户发送草稿前没有影响。发送后，指令和 URL 作为普通用户消息进入请求历史。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- chip 只校验和概括 URL，不在浏览器里解析品类。Agent 调用 `alibaba_catalog`；元数据损坏或并非品类结果时，卡片回退显示原始工具结果文本。
- 卡片不会凭空生成百分比进度或结果摘要。后台 Job 和 Agent 的完成回复仍是任务状态与报告的事实来源。
- 商品详情直链的执行依赖 `ali-bridge` 提供 Host 工具消费的批量详情 URL 命令。
- `DewuResultCard` 通过在 `job_output` 这个共用 key 上以 priority `-1` 注册，遮蔽了 `client-ui-tool` 的 `DetailsRow`。keyed cell 每个 priority 只容一个条目，用默认 `0` 注册会在 `apply()` 里抛错，条目不会激活。因此所有后台任务的结果行都落在这里渲染：得物筛款得到结构化面板，其他任务得到纯文本回退，而不再是 `DetailsRow` 的紧凑行。其他任务仍在运行、还没有可读文本时，卡片会检查轮询用的 `job_id` 前缀（`jobs.start({ kind: 'dewu-sourcing', ... })` 生成的任务 id 都带这个前缀）来判断是否属于得物任务，不属于时显示中性的"运行中…"，而不是误报"正在读取筛款结果"。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

`alibaba_catalog` Host 工具把 `dewuSourcing` envelope（`kind`、`url`、`categories`）写入 `tool/result.meta`；`catalog-card-model.ts` 会在卡片提供后续操作前收窄该记录。请让 envelope 与收窄逻辑保持同步，并让卡片操作始终走普通会话路径，而不是在浏览器里调用 Host 工具。

</details>
