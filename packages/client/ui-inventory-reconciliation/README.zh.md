---
kind: "package-reference"
description: "在 Web 输入栏核对项目间库存往来并下载结果。"
---

# 库存往来核对

[English](README.md) | 中文

## 概要

输入栏的「库存往来核对」读取 XLSX 工作簿里的「进货表」和「出库表」，下载包含这两张源表和新「最终」页的文件。浏览器在本机处理工作簿，关闭面板或更换文件时释放本次选中的文件和结果。

## 目录

- [核对库存](#run-a-reconciliation)
- [模型体验](#model-experience)
- [已知限制和暂缓事项](#known-limitations-and-deferred-work)

<a id="run-a-reconciliation"></a>

## 核对库存

运行 `pnpm dsh web --patch apps/cli/config/examples/inventory-reconciliation.cordis.yml` 启动 Web。在输入栏打开「更多 → 库存往来核对」，选择工作簿，点击「开始计算」，然后点击「下载结果」。

两张源表使用相同的十列表头，按 B 列商品编码关联。对每个商品，计算从五个项目列读取进货量和出库量，再按表头顺序将缺口与有余量的项目配对。「最终」按项目分别列出欠货和应收，随后列出待核差额和库存结余。总计每笔往来只计一次。

<a id="model-experience"></a>

## 模型体验

此功能在浏览器内运行，不增加模型工具、消息、token 或 KV 缓存输入。

<a id="known-limitations-and-deferred-work"></a>

## 已知限制和暂缓事项

- 源表采用固定模板表头，五个项目列填非负整数或留空。长条形码应使用文本格式保留完整数字。
- 含图片的源表须使用普通库存模板。导出会把两张库存源表复制到新工作簿。
