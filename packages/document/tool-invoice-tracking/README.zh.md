---
description: "登记回单和发票，复核匹配关系，导出共享财务台账。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-invoice-tracking

[English](README.md) | 中文

## 概述

财务成员用各自的账号维护共享台账和原件，可按任意顺序上传银行回单、发票 PDF 或浙江税务取票截图。本机独立运行时仍可使用两张明细表的演示工作簿。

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

Web 的 standard 和 PTC 预设包含此插件。在 BC 中把 `finance.root` 设为租户目录之外的本机绝对路径，并分配财务角色。网关注入 `DSH_FINANCE_ENABLED=1`、`DSH_FINANCE_ROOT` 和 `DSH_FINANCE_ACTOR`。未获授权的托管账号无法调用台账工具。请使用支持图片的模型、Office 渲染服务和本机可写工作区。

1. 上传整批单据，核对发票标题、双方、日期和金额。唯一且无冲突的一对一自动匹配。登记后集中确认拆票、合票、部分匹配和疑似重复项。跳过选择不会扣减余额。
2. 按供应商或日期查询未匹配回单、下载原件，或导出含「回单明细」「发票明细」「匹配跟踪」的 Excel 快照。在对话中确认更正、撤销匹配和作废。修改导出的文件不会更新台账。

新台账从空白开始，按需补传历史回单即可跨月匹配。不定时提醒，也不导入旧表格。独立演示时先传回单，再在同一工作区上传发票，记录追加到 `发票跟踪演示.xlsx`。

共享台账在查重前读取 PDF 的发票号码和左右两栏名称，保留票号前导零，并返回按原文订正的字段。请单独核对回单。付款方对应购买方，收款方对应销售方，我方收款并开票时也按此规则登记。

确认卡默认只显示最近一批上传的单据及相关历史候选，包括跨月和拆分付款。需要重看其他批次时，可要求“处理全部待确认单据”。本批未分配的回单与发票金额相同但只有一方名称一致时，工具会提示核对另一方。请先核对两份原件，再确认分配或更正。

如果本批所有原件都已登记且记录有效，系统直接展示最新台账，不重复入库。仅查看附件可传 `listOnly=true`。确认本批后，只要有已登记的单据就会向本机工作区导出完整工作簿，无需人工选择时也会导出。Web 客户端自动在右侧打开工作簿，点击会话中的文件卡片可再次查看当时的快照。导出失败时登记仍然保留，可用 `invoice_export` 重试。空批次不导出。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

发布包包含预设启动时加载的共享存储模块，以及按需加载的财务和二维码模块。网关负责授权和账号识别。`invoices.sqlite` 存储单据、原件、以分计的分配金额和变更前后记录。等待确认期间不占用写锁，版本过期时须重新确认。删除会话不影响归档。请用主机权限限制目录访问，并按数据库方式备份。同一操作系统账号下拥有完整文件访问权限的进程仍可读取该目录。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [文档工具](../tool-document/README.zh.md)介绍如何渲染 PDF 供模型查看。
- [Web 应用](../../bundle/web-app/README.zh.md)介绍可用的预设。

<a id="model-experience"></a>
## 模型体验

### register_bank_receipt, register_supplier_invoice

#### 模型看到的内容

财务模式下，`invoice_uploads` 列出最近上传的附件。将附件序号传给 `invoice_receipt_preview` 即可在聊天中放大回单图片，无需运行命令或转换文件。`invoice_fetch_pdf` 取回原件。登记后用 `invoice_reconcile` 自动匹配，`invoice_confirm_batch` 集中确认。`invoice_allocate` 和 `invoice_correct` 在财务确认后执行分配或更正。`invoice_query`、`invoice_history`、`invoice_original` 和 `invoice_export` 分别查询余额、查阅历史、提取原件和导出。独立演示工具返回工作簿路径、工作表和行号。

#### Token 影响

工具声明随角色而定。单据内容、待确认选项和查询结果页决定其余用量。

#### KV Cache 影响

插件挂载期间，工具声明保持不变。调用和结果追加到会话中，工作簿内容不会自动加入提示词。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **取票**需要服务机安装 Chrome 并提供桌面会话。仅支持浙江税务下载码。失败时重试或补传 PDF。每份归档原件上限 32 MB，二维码流程上限 20 MB。
- **识别范围**仅核对 PDF 首页。票号或名称栏无法可靠提取时不自动分配。登记接受 8 位或 20 位数字票号，其他格式留待核对补录。装有中文 OCR 的 Windows 主机会用两种放大比例核对明确标注的付款人和收款人户名。若竖线干扰了一次识别，系统会换个比例复读，只有两次清晰读数与提交的户名一致才通过复核。回单登记通过 `registered` 返回实际入账的户名，`original` 可供 `invoice_original` 取回原件。两次结果一致且户名主体仅有一个汉字读错时，登记会提示订正并保留原有主体类型附注。识别冲突或截断时需人工复核。其他版式和环境仍依赖模型识别。若仅回单一方户名多出“（个体工商户）”且金额一致，系统保留原文并提示确认，不会自动分配。重复上传不会改写已有记录。
- **适用范围**不包括税务验真和银行核销。推荐组合不穷举，财务可以指定其他分配方案。独立演示工作簿只追加明细，没有共享归档。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

[预设集成测试](../../bundle/web-app/tests/invoice-tracking.spec.ts)使用预先提取的字段。包内用例覆盖匹配、SQLite 事务、导出和二维码限制。识别精度和税务网站实时可用性仍需另行验证。

</details>
