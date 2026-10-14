---
kind: upgrade-guide
description: "索引注入行接受 body-end，阻塞解析的 bootstrap 脚本改用该位置。"
---

# 索引注入增加 body-end

[English](guide.md) | 中文

## 变更

`IndexInjectionPlacement` 原先是 `'head' | 'body'`。现在是 `'head' | 'body' | 'body-end'`。`head` 和 `body` 的渲染位置不变。`body-end` 紧挨在 `</body>` 之前渲染，启动就绪脚本跟在最后一条 body-end 行之后。随附的 bootstrap combo 脚本使用 `body-end`，这样内联加载标记可以在这些下载之前绘制。旧的页面解释器收到 `body-end` 行时会抛错。

## 迁移

1. 同时升级 Host 和页面。本仓库里的 Web、桌面和 worker 预览已经共用这个解释器。外部对 `IndexInjectionPlacement` 的穷尽分支需要补上 `body-end`。已有的 `head` 和 `body` 行保持不变。

2. 确认渲染后的 index 里，加载标记位于任何 `body-end` 脚本之前，`__DSH_BOOT_READY__` 位于最后一条之后。`head` 和 `body` 行仍分别跟在 head 与 body 的开始标签之后。
