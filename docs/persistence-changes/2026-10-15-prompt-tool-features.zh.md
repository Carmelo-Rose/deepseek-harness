---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-10-15-prompt-tool-features

[English](2026-10-15-prompt-tool-features.md) | 中文

## 概述

在用户来源元数据中记录请求级工具功能，并为同进程功能请求生产者增加用户来源变体；该记录接续相同根上的 user-rpc principal 确认。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-10-15-prompt-tool-features
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-13-user-rpc-principal"
    after: "cc4289833d78d9d73b254b39d46f2564211510b800050de7034563e47ca2219b"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-13-user-rpc-principal"
    after: "ea5d46b20a7c4089249c8e6f094798fee4da0c83242fe600f19e5ac7fc3cdf15"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-13-user-rpc-principal"
    after: "b608e3d58bf9ea0ff02f43e752147de39123a56f1eab85981f78ea7d736b3ec5"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-13-user-rpc-principal"
    after: "1cb49936a34e3b36582f4656609bf02782f58a5850de8efc961ba9eda02ff3ae"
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
