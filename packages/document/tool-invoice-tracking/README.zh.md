---
description: "在同一工作区的不同会话中，将银行回单和供应商发票分别登记到同一份 Excel 的两个工作表。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-invoice-tracking

[English](README.md) | 中文

## 概述

在一个会话上传银行付款回单，之后在同一本机工作区的另一个会话上传供应商发票。模型读取单据，两个工具把提取的字段分别追加到 `发票跟踪演示.xlsx` 的两个工作表。两次上传之间，工作簿保留在工作区。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

Web 的 standard 和 PTC 预设包含此插件。请在单独的可写本机工作区使用脱敏样例和支持图片输入的模型。扫描版 PDF 还需要可用的 Office 渲染服务。

1. 上传银行回单。打开回复中链接的工作簿，对照原件核对 `回单明细` 中的付款方、收款方、交易时间、金额和备注。
2. 在相同目录新开会话，只上传发票。核对 `发票明细` 中的发票号码、开票日期、购买方、销售方和价税合计。第一页保留原回单。

如果发票工具找不到工作簿，请检查工作区和文件名。工具不会另建替代表格。每次成功调用都会追加一行，如果写入结果不明确，请先查看工作簿再决定是否重试。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

会话所在目录决定文件路径，两个工具均不接受路径参数。插件拒绝只读会话和远程文件系统。工作簿跨会话保存记录，无需保持任务运行或读取另一会话的附件。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Office 工具](../tool-office/README.zh.md)介绍如何渲染 PDF 供模型查看。
- [Web 应用](../../bundle/web-app/README.zh.md)介绍可用的预设。

<a id="model-experience"></a>
## 模型体验

### register_bank_receipt, register_supplier_invoice

#### 模型看到的内容

提示词引导模型将上传的回单交给 `register_bank_receipt`、发票交给 `register_supplier_invoice` 登记。用户另有要求时，以用户要求为准。两个工具都返回工作簿路径、工作表名称和行号。无法辨认必填字段时，模型应先询问。

#### Token 影响

两个工具声明和一段处理说明占用固定上下文。其余用量取决于单据内容和提取的字段。

#### KV Cache 影响

插件挂载期间，工具声明保持不变。调用和结果追加到会话中，工作簿内容不会自动加入提示词。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **每个目录一份工作簿**——每个工作区保留一份 `发票跟踪演示.xlsx`，有文件读取权限的人都能看到其中的记录。
- **识别依赖模型和单据质量**——无法辨认或字段不明确时需要用户确认；工具不衡量识别准确率。
- **不做税务或对账校验**——工具不验证税务信息、不核销付款、不去重，也不监听邮箱。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

[预设集成测试](../../bundle/web-app/tests/invoice-tracking.spec.ts)使用预先提供的字段模拟两个会话，不衡量单据识别效果。

</details>
