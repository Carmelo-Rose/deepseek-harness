---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-23-prompt-tool-features

[English](2026-10-23-prompt-tool-features.md) | 中文

## 概述

在用户来源元数据中记录请求级工具功能，并为同进程功能请求生产者增加用户来源变体；该记录接续相同根上的 share-viewer principal 确认。fork 于 2026-10-15 首次记录该变更，合并官方 0.2.1-rc.3 后在官方记录之后重新记录。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-23-prompt-tool-features
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "dac14dbce10b0e76c205ff5641376f2a342e6a7022b96bc0066c3bc880bf23d1"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "7ec75571aa08c9133513c5bd582dc5d547cc99c777af8dff902b0d7982c4aac7"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "b3f5850552d9838a261996855241cb0762e721b243a6b67d8aa4704bca89c5fc"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-13-liveshare-share-viewer-principal"
    after: "0915e24b09f6860566d489681c7a0d0c96d2ad20955f446459e2b17622d3f4ec"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

既有 V4 记录仍然有效：省略 toolFeature 表示普通输入。新记录保留既有 user kind 与消息内容；新增的字符串选择实时能力，不改变消息解释。旧读取器可不消费功能字段而解释用户输入与已记录的请求头，或安全拒绝不支持的元数据。事件判别值、工具调用字段和请求头表示均未改变。当前接收入口校验功能可用性，注册表仅在消息被取出执行时为确切的 Agent 启用功能，未知选择在组装时失败。既有日志记录由此产生的每次工具 schema 添加或移除。变更一致地作用于收件箱消息、用户消息、developer-message 包装及标题请求消息集合。执行功能语义要求当前运行时，不承诺降级执行。前一记录新增的可选 principal 与本变更正交，并保持其 owner 默认语义。

<a id="verification"></a>
## 验证

核心功能、作用域、PTC 和工具测试共 299 项通过。API 测试覆盖持久来源元数据、队列编辑与插话、不可用功能拒绝，以及 requestId 重试。真实 Web Loader 回归的 8 个选中用例通过，覆盖默认、仅媒体、仅产品和叠加组合。media-tool-isolation 记录会话通过公开 Web 请求入口和真实 loop 生成，随后在两个独立并发进程中回放；五个 Turn 依次不含媒体工具、仅有 image_to_prompt、不含媒体工具、仅有 video_to_prompt、不含媒体工具，并记录四次添加或移除，结果元数据保持既有结构。

<a id="dev-note"></a>
## 开发备注

无。
