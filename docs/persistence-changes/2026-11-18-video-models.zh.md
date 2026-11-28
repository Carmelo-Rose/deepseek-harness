---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-18-video-models

[English](2026-11-18-video-models.md) | 中文

## 概述

新增必需的 video/generation-v2 检查点，保存直接视频任务的模型选择、明确素材角色及独立生成输出附件。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-18-video-models
baseline: false
changes:
  - root: "event:video/generation-v2"
    previous: null
    after: "4fe46604e4597e6dc2689a482c5ee332dd759cb9081e1d242eed38c868e0fc83"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

历史 video/generation 数据保持不变且继续可读，新读取端处理两类事件。旧读取端拒绝未知必需事件 video/generation-v2，不把 Wan 请求误当 H3；事件不标为可忽略。已有 Session 文件不被改写。未完成任务投影缓存版本提升，可从日志重建。

<a id="verification"></a>
## 验证

未验证：用户明确要求不运行检查或测试。源码用例覆盖模型限制、素材准入、终态事件与历史恢复；浏览器和持久化兼容性执行待授权。

<a id="dev-note"></a>
## 开发备注

无。
