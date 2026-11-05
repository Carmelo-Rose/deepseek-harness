---
kind: "package-reference"
description: "在 Web 输入栏核对项目间库存往来并下载结果。"
---

# 库存往来核对

[English](README.md) | 中文

## 概述

输入栏的「库存核对」读取 XLSX 工作簿里的「进货表」和「出库表」。发送后由浏览器计算，文件名和汇总数通过会话命令保存，结果旁会出现下载按钮。请在关闭或刷新页面前下载工作簿。

## 目录

- [核对库存](#run-a-reconciliation)
- [模型体验](#model-experience)
- [已知限制和暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="run-a-reconciliation"></a>

## 核对库存

运行 `pnpm dsh web --patch apps/cli/config/examples/inventory-reconciliation.cordis.yml` 启动 Web。在输入栏打开「更多 → 库存核对」，选择工作簿，再点击发送开始计算。在会话结果中点击「下载结果」，有待核差额时也可下载。首次核对成功后，尚未命名的会话会按服务端本地日期命名为 `库存核对-MMDD`。

「进货表」「出库表」和可选的「期初库存」使用相同的十列模板，B 列是商品编码。商品名称和颜色及规格可按任一顺序放在 C、D 列，表头须与内容对应。对每个商品和项目，用期初库存加本期进货减本期出库，再按项目列的顺序将缺口与有余量的项目配对。

工作簿打开时显示「最终」页。往来矩阵的行是欠货方，列是应收方。矩阵下方的明细可筛选，列出欠货方、应收方、条形码、数量、单价和金额。工作簿含「单价表」时，按 B 列商品编码匹配 E 列单价，金额按数量乘单价并四舍五入到两位小数。单价缺失、无效或冲突时，单价和金额留空，提示按受影响的商品编码去重计数。没有「单价表」时，按件数核对，单价和金额留空。

「往来明细」每笔占一行。「待核差额」列出未抵完的缺口，有单价时另列待核金额。「库存结余」列出剩余库存。三张明细页均可筛选，并冻结表头。标签用绿色标记「最终」，蓝色标记「往来明细」和「库存结余」，橙色标记「待核差额」，灰色标记源表。

<a id="model-experience"></a>

## 模型体验

### 输入栏入口与结果卡片

#### 模型看到的内容

输入栏入口注册在 `conversation.input.left` 插槽。浏览器计算后，会话命令只记录文件名和汇总数，用于会话展示，不进入模型上下文。原始工作簿和结果工作簿均留在浏览器。

#### Token 影响

库存核对无需调用模型，不消耗 token。

#### KV Cache 影响

库存核对不影响模型缓存。服务重启后，会话仍显示文件名和汇总数。刷新浏览器后，可以重新选择原工作簿生成下载。

## 已知限制和暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- 源表采用固定模板表头，五个项目列填非负整数或留空。长条形码应使用文本格式保留完整数字。
- 含图片的源表须使用普通库存模板。导出包含核对所用的源表。
- 包含本插件的版本可读取旧测试版本写入的 `inventory/reconciliation` 事件及发送给模型的库存消息。新的核对使用标准的 `command/run` 和 `command/done` 事件。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

核对在 Web Worker 中读取工作簿。`packages/client/ui-inventory-reconciliation/src/client/workbook.ts` 通过 ExcelJS 读写工作表，而 ExcelJS 的模型写入器把合并区域命名为 `mergeCells`、读取器却返回 `merges`，其工作表视图类型也没有声明 `tabSelected`。

</details>
