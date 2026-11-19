---
kind: upgrade-guide
description: "拼多多预览检测移除停点识别重试设置。"
---

# 移除拼多多停点识别重试设置

[English](guide.md) | 中文

## 变更

拼多多检测采集完整详情序列，不再在产品参数标题处停止。由于不再识别停点，商品违禁检测设置 `pddStopModelRetries` 已移除。

## 迁移

1. 从 `cordis.yml` 和覆盖层的商品违禁检测配置中移除 `pddStopModelRetries`。
2. 启动更新后的 profile，确认商品违禁检测配置加载成功。检测一个拼多多商品，确认报告包含完整详情序列或指出缺失图片。
