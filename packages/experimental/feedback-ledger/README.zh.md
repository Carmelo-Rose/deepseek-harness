---
description: "Host 插件：把消息评分和会话级反馈，连同各自描述的那一轮问答，写入一个只追加的 JSONL 台账，部署方无需启动后端即可读取。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-feedback-ledger

[English](README.md) | 中文

把每条消息评分（`feedback/message-put`、`feedback/message-delete`）和每条会话级反馈（`feedback/record`）记录到本地 JSONL 文件，并附上所描述那一轮问答的人类提问、assistant 回答、模型和工具名。Baoluo Gateway 跨租户读取该文件，供管理接口使用；数据不离开本机。

## 概述

反馈的权威来源仍是各自的 Session 日志。本插件在租户的其他存储旁保存一份展开后的副本，读取方既不需要理解 Session 格式，也不需要后端处于运行状态。活跃 Session 先 flush 再从存储读回；冷会话修改使用 `feedback/committed` 携带的日志前缀；每次启动都从已存 Session 补录缺失反馈，包括追加失败后的恢复。

## 目录

- [组合](#composition)
- [台账格式](#ledger-format)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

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

写入经由同一个队列串行执行。批次内按 `at` 从大到小追加，避免部分追加时旧 put 覆盖旧格式删除行；读取方必须按最大 `at` 折叠，不能只取文件中的最后一行。卸载时停止接收事件，并等待已排队的写入完成。新建目录采用 POSIX 0700 权限；新建台账与标记文件采用 0600。已有路径权限保持不变。

-----

<a id="ledger-format"></a>
## 台账格式

每行是一个 JSON 对象，包含 `v: 1`、取值为 `put` 或 `delete` 的 `op`、取值为 `message` 或 `session` 的 `kind`、`id` 以及折叠时间戳 `at`。读取方按 `id` 折叠：`at` 最大的行生效，相同时后出现的行生效。新消息行还携带源 Session 的 `seq`；没有该字段的旧行仍可读取。写入方跳过已记录的序号。墙钟回拨或时间相同时，新事件的 `at` 会提高到当前行之上；补录的旧事件使用低于当前行的 `at`，避免让已删除的评分重新生效。`createdAt`、`updatedAt` 和可选的删除字段 `deletedAt` 保留原始时间戳；旧删除行用 `at` 表示删除时间。

| 类型 | `id` | `at` | 字段 |
|---|---|---|---|
| `message` `put` | `m:<sessionId>:<messageId>` | 按序号顺序调整的 `updatedAt` | `rating`、可选 `category` 与 `note`、`createdAt`、`updatedAt` 以及问答信息 |
| `message` `delete` | 同上 | 按序号顺序调整的删除时间 | `sessionId`、`messageId`、`deletedAt`（旧行没有此字段） |
| `session` `put` | `s:<sessionId>:<seq>` | 反馈进入日志的时间 | `seq`、可选 `category` 与 `note`、`createdAt` 以及问答信息 |

问答字段均为可选：`prompt`（最近的前一条人类提问，最多 4000 个 UTF-16 码元，被截断时带 `promptTruncated`）、`response`（被评分的 assistant 消息；会话级反馈取之前最后一条有文本的 assistant 消息，最多 8000 个码元，被截断时带 `responseTruncated`）、`provider`、`model`、`tools`（提问与回答之间调用过的不重复工具名）、`sessionTitle` 和 `cwd`。只复制文本块。从 fork 父会话继承的反馈会被跳过。

每次启动扫描后，`<path>.backfill.json` 记录 `{ v, completedAt, sessions, lines, failed }`。`lines` 统计检查的反馈事件，包括已记录的序号；`failed` 列出读取或追加失败的 Session。已有标记不阻止恢复。实时追加失败会记录日志；仍保留在持久化 Session 日志中的反馈会在下次启动时重试。追加前，写入方丢弃无终止换行且无效的 JSON 尾部，或给完整的末行补换行；此前完整行保持不变。

<a id="model-experience"></a>
## 模型体验

无；台账只把已提交的反馈复制到文件，不增加模型请求、模型上下文或会话事件。

#### KV 缓存影响

无；插件不修改任何模型请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **每个文件只有一个写入方** — 追加只在单个进程内串行；共用同一 DSH home 的两个进程可能交错写入行。
- **问答信息只复制一次** — 每行保存记录反馈时的问答；之后 Session 被压缩或修改不会更新它，从未持久化的 Session 产生的行不带问答信息。
- **没有保留期** — 完整行保留；删除和修改以追加新行实现。只丢弃无终止换行且无效的尾部。损坏的完整行会使追加失败，需由维护者修复后，重启恢复才能成功。
- **启动恢复成本** — 每次启动都读取已存 Session 和已有台账；去重在内存中为每个反馈 id 保留一个序号集合。恢复要求 Session 日志仍保留且可读、台账可写；进程退出后无法恢复未持久化的反馈，运行时失败在重启时重试。
- **部署方确认** — Gateway/Console 源码在外部，本仓库未验证。读取方必须容忍消息行可选的 `seq`/`deletedAt`，保持最大 `at` 折叠，并用 `createdAt`/`updatedAt`/`deletedAt` 而非调整后的 `at` 展示墙钟时间。已有路径需由部署方检查权限；POSIX mode 不保证 Windows ACL 隔离。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

写入者为了顺序把 `at` 上调，每个读取方按最大 `at` 折叠；两者要一起修改。`tests/ledger-file.spec.ts` 保留真实文件 I/O——在一行完整记录写入后让追加失败，并写入被截断的尾部——因此恢复路径是针对文件系统验证的，而不是 mock。

</details>
