---
description: "选择视频、填写文案，并在 DSH 内审看剪辑结果。播放交付版参考剪辑（可开关审片配音和字幕）并对照原片选段，查看关键词画面偏差和复核结论，要求修改一句、查看或恢复旧版，并下载参考剪辑。"
kind: "package-reference"
---
# @deepseek-ai/dsh-ui-script-cut

[English](README.md) | 中文

## 概述

选择视频、填写文案，并在 DSH 内审看剪辑结果。播放交付版参考剪辑（可开关审片配音和字幕）并对照原片选段，查看关键词画面偏差和复核结论，要求修改一句、查看或恢复旧版，并下载参考剪辑。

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

通过 [script-cut 覆盖配置](../../../apps/cli/config/examples/script-cut/cordis.patch.yml) 挂载界面。输入框 chip 打开弹窗，选择一条视频或最近素材并填写文案。最近素材显示创建时间和所属会话，只有所属会话能重新打开它的审片。处理过任务的回合会在最后一条回复下方显示**打开审片**，不用展开该回合的工具调用即可重新打开审片。**填入输入框**生成可编辑请求并保留视频附件，点击发送才开始剪辑。逐句审片提供常用修改选项和候选替换，补充文字可选；同样填入输入框，自动带上任务、基准版本和句子。已有输入内容或正在提交时不填入，并保留表单。查看旧版只进行查看；恢复、停止和重试直接发送普通消息。左侧播放器播放交付的参考剪辑；审片配音跟随它的进度，字幕按每句配音区间显示，两者可分别关闭。每句列出自检得到的关键词画面偏差，并标出阻止发布的偏差；所选版本显示模型的复核结论。带字幕配音的样片保留为下载。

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

用户发送预填草稿后，模型收到包含文案、可选角色、补充要求及选定素材的用户消息。逐句修改附带任务、基准版本、句子和修改要求。恢复与停止消息携带所属任务标识。播放器选择和版本比较不进入模型请求。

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

- 审片查询要求 Host 任务运行时及经过认证的 Connection 路由。上传入口只接受一个附件，不支持的视频由 Host 拒绝。新候选制作期间继续显示当前视频。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

无。

</details>
