---
kind: upgrade-guide
description: "输入框插件须把 createDrafts 的上传布尔参数改为显式草稿选项。"
---

# 输入框草稿上传选项

[English](guide.md) | 中文

## 变更

`conversation.createDrafts(sessionId, files, options)` 的第三个参数接受选项对象，不再接受布尔值。显式选择图片上传方式的插件受影响；省略该参数仍立即上传。

## 迁移

1. 将第三个参数 `true` 改为 `{ upload: 'immediate' }`，`false` 改为 `{ upload: 'inline' }`。内联模式保留图片字节供提交，普通文件仍立即上传。
2. 需要在提交前保留本地原文件时使用 `{ upload: 'manual', kind: 'file' }`。调用 `serializeDraftAttachments(ids, signal)` 暂存文件并获得可复用回执；所属模式结束时释放草稿。
3. 重新构建插件，确认上传由预期操作触发。内置 Web 输入框的文件夹检测使用手动上传。
