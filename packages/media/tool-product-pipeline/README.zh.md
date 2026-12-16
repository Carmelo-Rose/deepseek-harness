---
description: "启动可恢复的商品图片任务，收集各主图、SKU 与详情分支结果。"
kind: "package-reference"
---
# @deepseek-ai/dsh-tool-product-pipeline

[English](README.md) | 中文

## 概述

将确认过的草稿中的可选 `colors` 对象原样传入。`version` 标识原图集合，`primary` 指定主色组，`overrides` 为单张目标指定颜色组。省略该对象时自动分配颜色。重试失败主图时可同时传入 `sourceJobId` 和 `onlyMain`，沿用同一会话中原任务的配色。

以持久后台任务生成商品图片；共享目录交付的成功运行由结果卡交付路径，不发完成通知，其余结果用 `job_output` 收集一次。[商品 overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) 挂载本工具、商品内核和任务消费者。

## 目录

- [工具](#tool)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="tool"></a>
## 工具

| Tool | Args | Behavior |
|---|---|---|
| `product_set` | `relativePath`；可选 `range`、`mainBackend`、`workflowId`、`parameters`、`onlyMain`、`retryMain`、`onlySlots` | 在当前发起 Session 下调用内核的持久 `start`，返回一个稳定后台任务 ID。 |

`range` 接受 `main`、`sku`、`main-sku`、`images`、`all`，省略时仍生成整套。默认 `workflowId` 为 `hat-62604171-v2`，保留已批准帽子提示词身份；仅主图／SKU 不加载其详情模板。显式 `images` 要求用户确切模板 ID。`mainBackend` 使用部署默认值，也可显式指定 `cloud` 或 `comfyui`。[内核 README](../product-pipeline/README.zh.md#service) 说明计量、分类及恢复要求。

准入后简短回复并停止。目录已发布的成功运行由结果卡交付路径，不发完成通知；不得承诺后续汇报。部分成功、失败或取消的运行会在会话内通知，随后调用一次 `job_output`。不得轮询或自动提交替代任务。准入或厂商接单结果可能未知；保留稳定 ID，在用户授权重试前核查原任务。所选图片或分支存在失败时，明确报告部分成功，并保留成功数／计划数、失败文件名、已记录尝试次数及安全重试指引。所选成品全部成功且目录已发布时，仅原样回复路径围栏，不带 `成品目录` 标题、完成句或数量。部分成功、失败及取消结果须在交付块之前保留必要的失败信息与警告。不得虚构未发布路径。下载 Host 上，将 `成品下载` 链接原样放在回复最后一行。

<a id="config"></a>
## 配置

无配置项。厂商 URL、商品根目录、云端默认值及持久存储由内核拥有。

## Model Experience

### Tool schema

#### What the model sees

生成的[工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-product-pipeline) 描述生成范围与来源、用户确切确认的产品参数、稳定任务确认以及一次结果收集。参数不得推断或从历史读取。

#### Token effect

已注册 schema 带来固定请求开销。

#### KV Cache effect

配置或插件注册改变前，schema 保持前缀稳定。

### Tool result

#### What the model sees

启动成功返回后台 ID 并要求简短确认。拒绝启动时返回可操作错误；准入未知包含稳定 ID。非成功完成通知和 `job_output` 区分部分成功与生成失败，说明未完成原图及已知尝试次数，并保留成品位置；共享目录交付的成功运行仅返回原样路径围栏，同一路径显示在结果卡上，不发通知。任务结果未知时，须先核查原任务再提交新请求。

#### Token effect

启动确认、非成功完成通知及已收集结果保留在 Session 中直到压缩；路径交付的成功运行只增加结果卡背后的结算事件。

#### KV Cache effect

结果追加在可复用的请求前缀后。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅 overlay** — 默认 Web roster 不挂载本工具。
- **要求持久组合** — 任务准入需要 jobs、storage-domain、Session 投影、已就绪的 workspace registry 和持久 Session 写入服务；结果收集需要 tool-jobs。
- **计划进度** — 商品提供者报告云端符合条件与待提交数量；详细阶段耗时留在 Host 日志。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

内核拥有持久准入与交付。本消费者校验工具参数并返回内核的稳定任务 ID。

</details>
