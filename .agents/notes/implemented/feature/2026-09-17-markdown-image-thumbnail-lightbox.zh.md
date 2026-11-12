# Agent Note: Markdown 图片以缩略图展示并可点击放大

Status: implemented

[English](2026-09-17-markdown-image-thumbnail-lightbox.md) | 中文

## 问题

助手 Markdown 图片（远程 HTTP(S)，以及经 `/api/file` 改写的 Host 本地路径）在对话里按原图宽度铺开。像 `dewu_sourcing_run` 的 `job_output` 这类产品图库会把多张主图贴进回复，挤占视口。

## 决策

`MarkdownText` 把所有允许的图片收成有界缩略图（长边上限 160px），点击后用同一源 URL 打开共享的 `ImageLightbox`。`MarkdownLabels.image` 承载打开提示/无障碍文案与 lightbox 字符串，由各 owner 的 locale seat 注入。嵌在 markdown 链接里的图片仍是普通 `<img>`，避免按钮套进锚点。

远程白名单、本地路径词表与失败回退仍归 [远程 Web Markdown 图片](../../archived/feature/2026-07-30-web-remote-markdown-images.md) 与 [会话正文本地媒体](../../archived/feature/2026-09-07-session-prose-local-media-display.md)；本笔记只管缩略尺寸与预览。

## 考虑过的替代方案

**只改 `tool-dewu-sourcing` 输出。** 专用卡片只能修好一处图库，其它 markdown 图片路径（示意图、文档预览、工具卡片）仍会铺满。

**在磁盘另生成缩略图文件。** 多一轮 I/O 与报告树文件；CSS `object-fit` 加上现有图片 URL 已能给出可读瓷砖和清晰 lightbox。

**复用消息附件的 `MessageImage` 瓷砖。** 那套需要持久附件引用与异步 loader；markdown 目标是同步 URL。

## 后果

筛款图库和其它正文图片在聊天里保持紧凑；点击缩略图看原图。链接徽章图继续走父级 URL，不会嵌套按钮。独立图片的 DOM 基线夹具会把 `<img>` 包进缩略图按钮。
