---
description: "启动商品检测批次，并基于已保存证据回答追问，不重复提交检测。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-product-compliance

[English](README.md) | 中文

## 概述

让对话 Agent 检查商品链接、选定来源文件夹、粘贴文案或本会话附件，也可使用已保存批次的原始素材重新检测。检测工具返回后台任务和新的报告标识。追问只读取已保存报告，不重复检测。结果区分发现的问题、疑似风险、缺少依据和未检测素材。把报告转发到企业微信或 dsh 内是报告上的人工操作，不是模型工具。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [Model Experience](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

与[检测服务](../product-compliance/README.zh.md)、工具和后台任务一起，在[可选 Web 覆盖层](../../../apps/cli/config/examples/product-compliance.cordis.yml)中挂载 `@deepseek-ai/dsh-tool-product-compliance`。`product_compliance_check` 每次接受一种来源：已保存的 `reportId`、`urls`、配置的 `rootId` 加 `relativePath`，或 `text` 加本会话所属的 `attachmentIds`。`urls` 是准确的淘宝或天猫商品链接，或一条 `mms.pinduoduo.com` 上的拼多多商家后台 goods_detail 链接。重新检测保留已保存的原始素材、商品名和分组，链接会重新采集；不能覆盖 `name` 或 `grouping`。新提交的会话素材须使用包含提供方前缀的完整附件标识，不能使用图片占位符里的缩短标识。`product_compliance_report({})` 按最近优先列出本会话已保存的报告。提供 `reportId` 时读取单份报告，可用 `productId` 或 `ruleId` 缩小结果；这两个筛选条件都要求提供 `reportId`。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxReportBytes` | `32768` | 完整报告或发现列表投影的 UTF-8 字节预算，包含省略说明。 |

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

执行器要求所属 Agent，并委托给 Web 界面使用的同一服务。不接受 Host 绝对路径或其他会话的附件。报告查询保留报告及商品失败原因和补查资格，省略识别缓存及内部问题标识，并明确说明截断；完整证据保留在网页报告和 Excel 导出中。已知历史文案使用服务提供的通俗说明，已停用的规则不进入结果。返回的证据和判断保持不变，读取报告不会改写保存的问题记录。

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

生成的[检测工具定义](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-product-compliance)说明新提交、已保存批次的重新检测、完整会话附件标识及只读查询。用户要求再检测但未提供报告时，Agent 先通过 `product_compliance_report({})` 找到 `reportId`，再调用 `product_compliance_check({ reportId })`。缺少业务依据和未检测素材不能描述为通过。

#### Token effect

可选插件挂载期间，两项工具定义增加固定请求 token。

#### KV Cache effect

插件或定义不变时，工具定义保持稳定。

### Tool result

#### What the model sees

`product_compliance_check` 返回报告及任务 id，说明进度和结果会以报告卡片显示在对话里，并要求 Agent 只用一句话告知已开始、不承诺之后复述报告，也不等待完成通知。完成时更新报告卡片，不唤醒对话模型。批次因淘宝登录暂停时，操作员在报告中继续。拼多多商家后台链接使用同一工具；证据是「产品参数」标题以上的手机预览图片，刷新仍无法离开的登录页会使该商品失败，而不会打开淘宝登录窗口。未提供 `reportId` 时，`product_compliance_report` 返回有界 JSON，包含报告标识、状态以及已保存的商品、问题、待确认和未检测计数；名称、重点问题及证据保留在报告中。提供 `reportId` 时返回商品覆盖情况与问题。两种查询都标明截断并说明下一步操作。两项工具都不暴露浏览器控制方法或登录输入。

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
