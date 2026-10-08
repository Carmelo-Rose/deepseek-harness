---
description: "在普通聊天中要求制作参考剪辑，或修改已有剪辑的一句。工具可创建任务、启动计算、发布已复核候选及恢复旧版。"
kind: "package-reference"
---
# @deepseek-ai/dsh-tool-script-cut

[English](README.md) | 中文

## 概述

在普通聊天中要求制作参考剪辑，或修改已有剪辑的一句。工具可创建任务、启动计算、发布已复核候选及恢复旧版。

## 目录

- [使用](#use-this-package)
- [实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用

在 [script-cut](../script-cut/README.zh.md) 和后台任务控制旁挂载工具。先 `create`，等待任务完成，查看带时间码画面，再 `render`。发布前查看两张核对图，调用 `publish` 时将返回的 `candidateVersion` 传入 `version`。修改已有剪辑需带 `taskId`、`baseVersion`、`beatId`。`view` 读取结果，`restore` 恢复版本，`stop` 停止计算。

-----

<a id="understand-the-implementation"></a>
## 实现

<details>
<summary>实现说明</summary>

任务数据由 Host 保存；工具结果保存可重开的任务标识。模型选择与画面复核沿用打包的 skill，计算沿用 Python 脚本。审片界面从持久结果读取媒体和逐句数据。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Media](../README.zh.md)
- [Tools](../../../docs/cookbook/adding-a-tool.zh.md)
- [Testing](../../../docs/testing.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 请求与结果

#### 模型看到的内容

[工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-script-cut) 定义工具字段和指令。结果包含任务标识、后台句柄、候选目录和版本，或结构化的已发布审片数据。

#### Token 影响

内容随文案、句子数量、复核结果与修改要求增长。

#### KV Cache 影响

请求和结果追加到会话，不替换已有历史。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 工具要求一个所属的活动 Agent。模型必须支持图片输入才能选段与复核。发布记录模型的画面复核结果，用户审看交付的参考剪辑（叠加审片配音和字幕）、关键词画面偏差及披露的缺口。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

无。

</details>
