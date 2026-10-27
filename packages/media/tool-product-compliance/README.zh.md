---
description: "启动商品检测批次，并基于已保存证据回答追问，不重复提交检测。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-product-compliance

[English](README.md) | 中文

## 概述

让对话 Agent 检查商品链接、选定来源文件夹、粘贴文案或本会话附件。检测工具返回后台任务和报告标识。追问读取已保存报告，不重复检测。结果区分发现的问题、疑似风险、缺少依据和未检测素材。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [Model Experience](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

与[检测服务](../product-compliance/README.zh.md)、工具和后台任务一起，在[可选 Web 覆盖层](../../../apps/cli/config/examples/product-compliance.cordis.yml)中挂载 `@deepseek-ai/dsh-tool-product-compliance`。`product_compliance_check` 每次接受一种来源：`urls`、配置的 `rootId` 加 `relativePath`，或 `text` 加本会话所属的 `attachmentIds`。`urls` 是准确的淘宝或天猫商品链接，或一条 `mms.pinduoduo.com` 上的拼多多商家后台 goods_detail 链接。`product_compliance_report` 读取准确的 `reportId`，可用 `productId` 或 `ruleId` 缩小结果。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxReportBytes` | `32768` | 完整报告投影的 UTF-8 字节预算，包含省略说明。 |

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

执行器要求所属 Agent，并委托给 Web 界面使用的同一服务。不接受 Host 绝对路径或其他会话的附件。报告查询保留报告及商品失败原因和补查资格，省略识别缓存及内部问题标识，并明确说明截断；完整证据保留在网页报告和 Excel 导出中。

</details>

<a id="further-exploration"></a>
## 进一步阅读

- [检测服务](../product-compliance/README.zh.md) — 素材、规则和持久化。
- [检测界面](../ui-product-compliance/README.zh.md) — 证据和人工登录。
- [任务工具](../../jobs/tool-jobs/README.zh.md) — 完成通知和结果收取。

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

生成的[检测工具定义](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-product-compliance)说明提交、会话附件归属及只读追问查询。缺少业务依据和未检测素材不能描述为通过。

#### Token effect

可选插件挂载期间，两项工具定义增加固定请求 token。

#### KV Cache effect

插件或定义不变时，工具定义保持稳定。

### Tool result

#### What the model sees

`product_compliance_check` 返回报告及任务 id，说明进度和结果会以报告卡片显示在对话里，并要求 Agent 只用一句话告知已开始、不承诺之后复述报告，也不等待完成通知。完成时更新报告卡片，不唤醒对话模型。批次因淘宝登录暂停时，操作员在报告中继续。拼多多商家后台链接使用同一工具；证据是「产品参数」标题以上的手机预览图片，刷新仍无法离开的登录页会使该商品失败，而不会打开淘宝登录窗口。`product_compliance_report` 响应用户主动追问，返回包含商品覆盖情况与问题的有界 JSON；截断时说明下一步查询方式。两项工具都不暴露浏览器控制方法或登录输入。

#### Token effect

任务回执和用户主动请求的有界报告查询进入工具历史；完成时不增加模型通知，界面保留模型尚未请求的证据。

#### KV Cache effect

工具结果追加在已有请求历史后，不改变早先指令。

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- 工具不能代替人完成登录验证；需要在网页报告中继续操作。
- 大报告可能需要缩小查询范围；来源限制及不确定判断始终保留在完整报告中。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护上下文 — 点击展开</summary>

本包沿用仓库工具插件模板，业务行为由检测服务负责。

</details>
