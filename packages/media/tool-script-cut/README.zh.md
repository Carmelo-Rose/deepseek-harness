---
description: "在普通聊天中要求制作参考剪辑，或修改已有剪辑的一句。工具可创建任务、启动计算、发布已复核候选及恢复旧版。"
kind: "package-reference"
---
# @deepseek-ai/dsh-tool-script-cut

[English](README.md) | 中文

## 概述

同一条素材可按文案选择动作，也可保留原声、剪掉口播中的停顿和重拍。你可以在 DSH 内复核候选并发布版本；去停顿变体共用一个版本且保留原声。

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

在 [script-cut](../script-cut/README.zh.md) 和后台任务控制旁挂载工具。`create` 默认 `mode: 'pick'`，必须有文案并启动建档计时；等待 job 完成后，`probe` 返回说话区间、可选粗转写、文案重合度及 `pick`、`trim` 或 `ask` 建议。有人声但没有转写或与文案不符时先问用户。若用户明确说跳过口播文案、只剪停顿，`create(mode: 'trim')` 可不传文案，也不会启动预处理。调用 `trim` 时传入 `baseVersion`，并可选重拍策略、keep/drop 区间、静音阈值或停顿时长。默认保留后一遍，并在同一版本中加入留第一遍的变体。等待 job 完成后，`inspect` 返回 `segmentsJson` 和每个变体的切点图；必须用 `read_image` 查看全部图片，再通过 `publish` 提交画面复核结论。`keep` 和 `drop` 需使用逗号分隔的非负原片区间，且结束值必须大于起始值。`noiseDb` 必须是有限且不大于 0 的数；`pauseSeconds` 必须是有限正数。按文案模式要查看带时间码的素材图后调用 `render`，发布前查看返回的所有核对图。修改已有按文案剪辑需要带 `taskId`、`baseVersion` 和 `beatId`。`view` 读取结果，`restore` 恢复版本，`stop` 停止计算。对用户的完成回复只有一两句，说明成片已好以及原片到成片的时长；区间留在 publish 的 review 里。对话默认播放留后一遍。

-----

<a id="understand-the-implementation"></a>
## 实现

`script_cut` 工具仅在 `scriptCut` 服务可用时提供；服务缺失不会阻止 preset 启动。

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

[工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-script-cut) 定义工具字段和指令。probe 结果包含说话区间、可选转写与重合度，以及模式建议。去停顿结果包含后台句柄或已发布的变体数据、保留区间、剪掉区间及原因、切点图路径和下载路由。按文案模式结果包含任务标识、候选目录、EDL 和复核数据。

#### Token 影响

内容随文案、probe 说话段与转写、去停顿区间数量、复核结果和修改要求增长。

#### KV Cache 影响

请求和结果追加到会话，不替换已有历史。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 工具要求一个所属的活动 Agent。按文案模式需要图片输入来选段和复核；去停顿模式需要图片输入，以便发布前查看每张切点图。Windows 使用 System.Speech 粗转写；其他平台没有转写，因此检测到人声但无法转写时建议询问用户。按文案产物包含单独的审片配音和字幕；去停顿产物保留原声，不支持逐句修改或关键词画面偏差检查。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

无。

</details>
