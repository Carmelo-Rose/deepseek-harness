---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-12-prompt-tool-features

[English](2026-10-12-prompt-tool-features.md) | 中文

## 概述

在用户来源元数据中记录请求级工具功能，并为同进程功能请求生产者增加用户来源变体。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-12-prompt-tool-features
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-05-working-directory-attribution"
    after: "18f1f4e13b65859adf4a6364e0f44dda8a248edff13bc6e0dbd5a71c47a1dbfd"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-05-working-directory-attribution"
    after: "0fdf4ae9559a3edcee7820442b57ff1f3008a73d266e99b066c42605461a6d3e"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-07-title-reasoning-effort"
    after: "89f6bd286483ec0881dceb15845b03a13812593ba266523c07223b7cd1632f23"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-05-working-directory-attribution"
    after: "4c4465266963bb80a6c8202f6c14871dc150d32793754e389475f6ecdbaeee36"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

既有 V4 记录仍然有效：省略 toolFeature 表示普通输入。新记录保留既有 user kind 与消息内容；新增的字符串选择实时能力，不改变消息解释。旧读取器可不消费功能字段而解释用户输入与已记录的请求头，或安全拒绝不支持的元数据。事件判别值、工具调用字段和请求头表示均未改变。当前接收入口校验功能可用性，注册表仅在消息被取出执行时为确切的 Agent 启用功能，未知选择在组装时失败。既有日志记录由此产生的每次工具 schema 添加或移除。变更一致地作用于收件箱消息、用户消息、developer-message 包装及标题请求消息集合。执行功能语义要求当前运行时，不承诺降级执行。

<a id="verification"></a>
## 验证

核心功能、作用域、PTC 和工具测试共 299 项通过。API 测试覆盖持久来源元数据、队列编辑与插话、不可用功能拒绝，以及 requestId 重试。真实 Web Loader 回归的 8 个选中用例通过，覆盖默认、仅媒体、仅产品和叠加组合。media-tool-isolation 记录会话通过公开 Web 请求入口和真实 loop 生成，随后在两个独立并发进程中回放；五个 Turn 依次不含媒体工具、仅有 image_to_prompt、不含媒体工具、仅有 video_to_prompt、不含媒体工具，并记录四次添加或移除，结果元数据保持既有结构。

<a id="dev-note"></a>
## 开发备注

无。
