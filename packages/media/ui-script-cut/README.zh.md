---
description: "选择视频、填写文案，并在 DSH 内审看剪辑结果。播放交付版参考剪辑（可开关审片配音和字幕）并对照原片选段，查看关键词画面偏差和复核结论，要求修改一句、查看或恢复旧版，并下载参考剪辑。"
kind: "package-reference"
---
# @deepseek-ai/dsh-ui-script-cut

[English](README.md) | 中文

## 概述

在输入框用一条视频直接发起口播去停顿，无需文案；在 DSH 内审看保留原声的结果。界面也能审看已有的按文案逐句剪辑，对照原片查看剪点图和复核结论、要求修改、恢复旧版并下载结果。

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

通过 [script-cut 覆盖配置](../../../apps/cli/config/examples/script-cut/cordis.patch.yml) 挂载界面。输入框的**口播去停顿** chip 会填入调用内置去停顿流程的请求、打开只接收一条视频的附件选择并聚焦输入框；不需要文案，发送后开始处理。退出 chip 会收回未改动的草稿和本 chip 挑过的附件。处理过任务的回合会在最后一条回复下方显示**打开审片**，不用展开该回合的工具调用即可重新打开审片。已有逐句剪辑的审片提供常用修改选项和候选替换，补充文字可选；同样填入输入框，自动带上任务、基准版本和句子。已有输入内容或正在提交时不填入，并保留表单。查看旧版只进行查看；恢复、停止和重试直接发送普通消息。按文案模式的播放器在原片旁播放交付剪辑；审片配音跟随进度，字幕按每句配音区间显示，两者可分别关闭。每句列出自检得到的关键词画面偏差，并标出阻止发布的偏差；所选版本显示模型的复核结论。去停顿模式播放保留原声的结果，并可在同一版本内切换重拍变体；界面显示素材与成片时长、每个剪掉的区间及原因、变体切点图和下载链接。手动调整区间通过聊天发送新的 `keep` 或 `drop` 值，面板不直接编辑区间。带字幕配音的按文案样片保留为下载。

`pollIntervalMs` 可调整任务刷新间隔，默认 2000 毫秒。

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

用户发送 chip 草稿和一条视频附件后，模型收到明确的去停顿请求及视频附件，不会收到文案。模型调用内置去停顿流程并查看切点图后发布；该请求不让模型按文案匹配画面动作。已有按文案任务的逐句修改附带任务、基准版本、句子和修改要求；去停顿修正通过聊天携带原素材的 `keep` 或 `drop` 区间。恢复与停止消息携带所属任务标识。播放器选择和版本比较不进入模型请求。

##### 英文修改消息

```markdown
Modify script cut: taskId={id}, baseVersion={version}, beatId={beat}. Request: {request}. Change only this sentence, rerun checks and visually review before publishing.
```

##### 中文修改消息

```markdown
修改文案剪辑：taskId={id}，baseVersion={version}，beatId={beat}。要求：{request}。只改这句，重新自检并看图复核后发布新版。
```

#### Token 影响

内容随文案、句子数量、复核结果与修改要求增长。

#### KV Cache 影响

请求和结果追加到会话，不替换已有历史。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 审片查询要求 Host 任务运行时及经过认证的 Connection 路由。上传入口只接受一个附件，不支持的视频由 Host 拒绝。去停顿模式不提供逐句编辑或面板内区间编辑；用户通过聊天要求修改区间。新候选制作期间继续显示当前视频。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

无。

</details>
