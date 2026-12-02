---
kind: upgrade-guide
description: "商品模板预览从内联 data URL 改为需要认证的图片 URL。"
---

# 商品模板预览 URL

[English](guide.md) | 中文

## 变更

`productPipeline.listTemplates` 远程接口的 `preview` 和 `previews` 返回需要认证的图片 URL，不再返回内联 data URL。卡片 URL 提供缩略图，页面 URL 提供原图。URL 标识已校验的文件版本，成功读取目录后可用。

## 迁移

1. 将返回的 URL 用作图片地址，或通过已认证的 Host 连接读取；不要将其解析为 Base64 data URL。
2. 模板更改后刷新目录，确认卡片和放大页面能通过新 URL 加载。
