---
description: "Host 插件：把消息评分和会话级反馈，连同各自描述的那一轮问答，写入一个只追加的 JSONL 台账，部署方无需启动后端即可读取。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-feedback-ledger

[English](README.md) | 中文

把每条消息评分（`feedback/message-put`、`feedback/message-delete`）和每条会话级反馈（`feedback/record`）记录到本地 JSONL 文件，并附上所描述那一轮问答的人类提问、assistant 回答、模型和工具名。Baoluo Gateway 跨租户读取该文件，供管理接口使用；数据不离开本机。

## 概要

反馈的权威来源仍是各自的 Session 日志。本插件在租户的其他存储旁保存一份展开后的副本，读取方既不需要理解 Session 格式，也不需要后端处于运行状态。活跃 Session 先 flush 再从存储读回；冷会话修改使用 `feedback/committed` 携带的日志前缀；台账首次启动时导入所有已存 Session 中的已有反馈。

## 目录

- [组合](#composition)
- [台账格式](#ledger-format)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="composition"></a>
## 组合

在 Session store 和 Session 持久化后端旁挂载本插件；它注入 `sessions` 与 `sessionPersistence`。评分和反馈本身由 [message-feedback](../../feedback/message-feedback/README.zh.md) 与 [command-feedback](../../feedback/command-feedback/README.zh.md) 产生。

| 键 | 默认值 | 含义 |
|---|---|---|
| `path` | `<DSH home>/storages/feedback_ledger.jsonl` | 台账文件。历史导入标记写入 `<path>.backfill.json`。 |

```yaml
- id: feedback-ledger
  name: '@deepseek-ai/dsh-experimental-feedback-ledger'
```

写入经由同一个队列串行执行。卸载时停止接收事件，并等待已排队的写入完成。

-----

<a id="ledger-format"></a>
## 台账格式

每行是一个 JSON 对象，包含 `v: 1`、取值为 `put` 或 `delete` 的 `op`、取值为 `message` 或 `session` 的 `kind`、`id` 以及折叠时间戳 `at`。读取方按 `id` 折叠：`at` 最大的行生效，相同时后出现的行生效。历史导入可能重复写入实时路径已写的行；折叠规则使重复无害。

| 类型 | `id` | `at` | 字段 |
|---|---|---|---|
| `message` `put` | `m:<sessionId>:<messageId>` | 条目的 `updatedAt` | `rating`、可选 `category` 与 `note`、`createdAt`、`updatedAt` 以及问答信息 |
| `message` `delete` | 同上 | 删除事件进入日志的时间 | `sessionId`、`messageId` |
| `session` `put` | `s:<sessionId>:<seq>` | 反馈进入日志的时间 | `seq`、可选 `category` 与 `note`、`createdAt` 以及问答信息 |

问答字段均为可选：`prompt`（最近的前一条人类提问，最多 4000 个 UTF-16 码元，被截断时带 `promptTruncated`）、`response`（被评分的 assistant 消息；会话级反馈取之前最后一条有文本的 assistant 消息，最多 8000 个码元，被截断时带 `responseTruncated`）、`provider`、`model`、`tools`（提问与回答之间调用过的不重复工具名）、`sessionTitle` 和 `cwd`。只复制文本块。从 fork 父会话继承的反馈会被跳过。

导入完成后，`<path>.backfill.json` 记录 `{ v, completedAt, sessions, lines, failed }`。标记存在时不再导入；`failed` 列出日志无法读取的 Session。

<a id="model-experience"></a>
## 模型体验

无；台账只把已提交的反馈复制到文件，不增加模型请求、模型上下文或会话事件。

#### KV 缓存影响

无；插件不修改任何模型请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **每个文件只有一个写入方** — 追加只在单个进程内串行；共用同一 DSH home 的两个进程可能交错写入行。
- **问答信息只复制一次** — 每行保存记录反馈时的问答；之后 Session 被压缩或修改不会更新它，从未持久化的 Session 产生的行不带问答信息。
- **没有保留期** — 文件只增长；删除和修改以追加新行实现，不改写旧行。
- **每个台账只导入一次** — 历史导入会完整读取每个已存 Session 一次；`failed` 中的 Session 不会重试，除非删除标记文件。
