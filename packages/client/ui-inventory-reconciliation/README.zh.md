---
kind: "package-reference"
description: "在 Web 输入栏核对项目间库存往来并下载结果。"
---

# 库存往来核对

[English](README.md) | 中文

## 概述

输入栏的「库存往来核对」读取 XLSX 工作簿里的「进货表」和「出库表」。浏览器在本机计算，在当前会话显示结果和下载入口。请在关闭或刷新页面前下载留存。

## 目录

- [核对库存](#run-a-reconciliation)
- [模型体验](#model-experience)
- [已知限制和暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="run-a-reconciliation"></a>

## 核对库存

运行 `pnpm dsh web --patch apps/cli/config/examples/inventory-reconciliation.cordis.yml` 启动 Web。在输入栏打开「更多 → 库存往来核对」，选中工作簿即开始计算。在结果卡片点击「下载结果」，有待核差额时也可下载。

两张源表使用相同的十列表头，按 B 列商品编码关联。对每个商品，按项目列的顺序将缺口与有余量的项目配对。工作簿打开时显示「最终」页的总数和往来矩阵，行是欠货方，列是应收方。「往来明细」每笔占一行，「待核差额」列出未抵完的缺口，「库存结余」列出剩余库存。四张报表页的内容居中。三张明细页均可筛选，并冻结表头。

<a id="model-experience"></a>

## 模型体验

### 输入栏入口与结果卡片

#### 模型看到的内容

输入栏入口注册在 `conversation.input.left` 插槽，结果卡片注册在 `conversation.localActivity` 插槽，两者都留在浏览器页面内。本包不注册工具、提示词或会话事件，模型轮次只带用户提交的文字。

#### Token 影响

不直接增加 token；选表、计算和下载都不会进入模型请求。

#### KV Cache 影响

不直接影响模型请求。活动状态和它持有的工作簿字节随浏览器页面一起释放。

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
