---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-09-image2-reference-nano-banana-3

[English](2026-12-09-image2-reference-nano-banana-3.md) | 中文

## 概述

为 Image2 会话事件记录 Nano Banana 3 的对照结果与显式参考选项。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-09-image2-reference-nano-banana-3
baseline: false
changes:
  - root: "event:image2/job-end"
    previous: "2026-12-09-image2-nano-banana-3"
    after: "f2cc226ade6a99646f8cf36ba09a829b2080963ec5ecaa302bd61d05a3a6ed00"
    decision: same-version
  - root: "event:image2/job-progress"
    previous: "2026-12-09-image2-nano-banana-3"
    after: "82a0f26817551bbc4288394ecc3799562345cab9b434741deda5baa5c1dab68e"
    decision: same-version
  - root: "event:image2/job-start"
    previous: "2026-12-09-image2-nano-banana-3"
    after: "3fd1f6a7c4d38de73761b25e154d24aa3f6295496b382877564fd180d2b4b707"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有事件的模型字面量和参考字段保持原样。当前读取方优先读取新增的可选完整请求和结果字段。旧读取方只看到旧版支持的请求和结果子集。仅选择 Nano Banana 3 的显式请求向旧读取方呈现空清单，以免被解释为生成全部参考图。旧读取方仍可展示主任务和可识别的参考结果。

<a id="verification"></a>
## 验证

已更新事件编解码与参考生成的回归用例。未运行本地测试或服务机验收。

<a id="dev-note"></a>
## 开发备注

无。
