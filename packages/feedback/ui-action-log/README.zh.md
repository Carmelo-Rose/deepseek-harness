---
description: "宿主插件：把目录中允许的界面点击追加到 harness home 下的 storages/ui_actions.jsonl。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-action-log

[English](README.md) | 中文

把一次明确的界面点击记成 `<DSH home>/storages/ui_actions.jsonl` 中的一行 JSON。该文件与 `feedback_ledger.jsonl` 放在一起。部署方不启动此后端也能读取。文件里的内容不是会话事件，不是模型输入，也不是发往外部的遥测。

## 概述

按钮调用 `createUiActionRecorder`，再调用 `recordUiAction(plugin, action, target?)`。浏览器把该请求发给 `uiActionLog` Remote。本插件用已提交的目录校验它，然后追加一行，或丢弃该请求。写入失败不会让 Remote 调用拒绝。

## 目录

- [组合](#composition)
- [行格式](#line-format)
- [目录文件](#catalog)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="composition"></a>
## 组合

把插件挂到 web profile。Web bundle 的行 id 是 `ui-action-log`。日志路径是 `<DSH home>/storages/ui_actions.jsonl`，不是配置项。网关租户上这条路径是 `<tenantRoot>/<login>/storages/ui_actions.jsonl`。行内不写登录名。

```yaml
- id: ui-action-log
  name: '@deepseek-ai/dsh-ui-action-log'
```

浏览器辅助函数在 `@deepseek-ai/dsh-ui-action-log/src/record.ts`。`createUiActionRecorder` 绑定 Remote 的 `record` 方法。命名空间不存在时，`uiActionSender` 返回一个已解决的 promise。两个函数都不会向点击处理函数抛出错误。

新建目录使用 POSIX 模式 0700。新建日志文件使用 0600。已有权限保持不变。同一进程内的追加按顺序执行。卸载时停止接受新请求，并等待已经排队的写入。

-----

<a id="line-format"></a>
## 行格式

每一行是一个 UTF-8 JSON 对象，并以换行结束。字段只有 `v`、`at`、`plugin`、`action`，以及可选的 `target`。

```json
{"v":1,"at":1731600000000,"plugin":"image2","action":"retry","target":"job_abc"}
```

| 字段 | 规则 |
|---|---|
| `v` | 始终为 `1`。 |
| `at` | 事件时间，Unix 毫秒。请求可以带上它；否则使用后端时钟。 |
| `plugin` | 目录中的稳定功能 id，不是 npm 包名。 |
| `action` | 目录中的稳定动作 id，小写短横线形式。 |
| `target` | 可选的短任务或图片 id。字符为 `[A-Za-z0-9_.:-]`，最多 64 个。 |

请求在以下情况不写入：目录中没有该对、字段无效、带了不合法的 `target`，或带换行的整行会超过 512 字节。已有行不会被改写。

-----

<a id="catalog"></a>
## 目录文件

允许名单是 `packages/feedback/ui-action-log/ui-action-catalog.json`。插件在启动时从包内加载该文件。同一路径也是管理台中文显示名的来源：每条有 `plugin`、`pluginLabel`、`action` 和 `actionLabel`。重复的一对，或不是目录版本 1 的文件，会使插件加载失败。

-----

<a id="model-experience"></a>
## 模型体验

无；插件只把目录中允许的界面点击追加到本地文件，不增加模型请求、模型上下文或会话事件。

#### KV 缓存影响

无；插件不修改任何模型请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **每个进程一个写入方** — 追加只在单个进程内串行；共用同一个 harness home 的两个进程可能交错写入行。
- **不重放** — 失败的追加以 debug 记录，不会重试。发出该请求的点击不会被保存。
- **目录是封闭的** — 不在 `ui-action-catalog.json` 中的插件或动作会被丢弃。新增按钮必须在同一次改动里补上目录条目。
- **没有保留期** — 文件只增长。运维在本插件之外删除或轮转它。

<a id="dev-note"></a>
### 开发备注

[行测试](tests/line.spec.ts)覆盖目录拒绝、字段检查和 512 字节上限。[追加测试](tests/append.spec.ts)覆盖创建目录、只追加写入，以及失败的写入仍然解决。[记录器测试](tests/record.spec.ts)覆盖一次手势一次调用。
