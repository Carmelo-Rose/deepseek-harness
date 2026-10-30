# Agent Note: 拼多多买家预览标题

Status: implemented

[English](2026-10-29-pinduoduo-preview-title.md) | 中文

## Problem

[装修预览检测](2026-10-27-pinduoduo-preview-compliance.zh.md)在产品参数标题处停止。它的图片栈没有独立商品标题，可能漏掉标题中的防晒等宣称。

## Decision

检测另外从 `goods.html` 买家预览 iframe 读取标题和商品 ID，仅在 ID 与商家链接一致时使用标题。它不读取该 iframe 的 SKU 或参数字段。装修预览图片的停止条件不变。

## Alternatives considered

**读取全部买家预览字段。** 这会将检测扩展到标题之外的 SKU 和参数内容。已放弃。

**读取商家表单。** 表单不是买家预览，可能包含仅供编辑的内容。已放弃。

## Consequences

- 买家预览缺失、未加载或商品 ID 不一致时，标题保持未检测。
- 已有报告保留原结果；新检测使用当前范围。
