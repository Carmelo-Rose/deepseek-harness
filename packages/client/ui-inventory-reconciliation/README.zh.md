---
kind: "package-reference"
description: "在 Web 输入栏核对项目间库存往来并下载结果。"
---

# 库存往来核对

[English](README.md) | 中文

## 概述

输入栏的「库存往来核对」读取 XLSX 工作簿里的「进货表」和「出库表」。选中的文件先放入输入框，发送后浏览器在本机计算，并在当前会话显示结果和下载入口。请在关闭或刷新页面前下载留存。

## 目录

- [核对库存](#run-a-reconciliation)
- [模型体验](#model-experience)
- [已知限制和暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="run-a-reconciliation"></a>

## 核对库存

运行 `pnpm dsh web --patch apps/cli/config/examples/inventory-reconciliation.cordis.yml` 启动 Web。在输入栏打开「更多 → 库存往来核对」，选择工作簿，可输入说明，再点击发送开始计算。在会话结果中点击「下载结果」，有待核差额时也可下载。

两张源表使用相同的十列表头，按 B 列商品编码关联。对每个商品，按项目列的顺序将缺口与有余量的项目配对。工作簿打开时显示「最终」页的总数和往来矩阵，行是欠货方，列是应收方。「往来明细」每笔占一行，「待核差额」列出未抵完的缺口，「库存结余」列出剩余库存。四张报表页的内容居中。三张明细页均可筛选，并冻结表头。

<a id="model-experience"></a>

## 模型体验

### 输入栏入口与结果卡片

#### 模型看到的内容

输入栏入口注册在 `conversation.input.left` 插槽，提交后将文件名、用户说明和计算状态记录到当前 Session，并在聊天时间线显示。工作簿字节和计算结果文件留在浏览器。本包不注册模型工具或提示词，核对记录不进入模型请求。

#### Token 影响

不直接增加 token；核对记录和文件均不会进入模型请求。

#### KV Cache 影响

不直接影响模型请求。Session 保留核对记录，浏览器页面释放时不保留结果文件。

## 已知限制和暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- 源表采用固定模板表头，五个项目列填非负整数或留空。长条形码应使用文本格式保留完整数字。
- 含图片的源表须使用普通库存模板。导出会把两张库存源表复制到新工作簿。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

核对在 Web Worker 中读取两张源表，不会上传它们。`packages/client/ui-inventory-reconciliation/src/client/workbook.ts` 通过 ExcelJS 读写工作表，而 ExcelJS 的模型写入器把合并区域命名为 `mergeCells`、读取器却返回 `merges`，其工作表视图类型也没有声明 `tabSelected`。

</details>
