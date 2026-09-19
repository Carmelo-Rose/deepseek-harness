---
description: "浏览器 generate_video 卡片：明确等待预期、原生视频播放、持久下载，并区分停止和失败状态。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-generate-video

[English](README.md) | 中文

## 概述

把 `generate_video` 调用显示为专用会话卡片。运行中给出真实等待预期而不虚构进度；成功后内联播放持久 MP4，并把直接下载动作与生成参数放在一起。停止、失败、结果元数据异常和浏览器播放失败分别表达。卡片只读取持久显示元数据和经 Session 授权的附件路由。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在 Web 组合中把它挂载到 `ui-tool` 之后；它为 `generate_video` 注册具名 `tool.call.toolview` 条目。

### 何时选择

凡是提供模型视频工具的组合都应选择此界面。没有它时，调用仍可通过通用工具卡使用，但没有内联播放、视频专属等待提示和直接 MP4 下载。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

`GenerateVideoRow` 从工具调用生命周期推导状态。它防御性收窄 `tool/result.meta.files[0]`，再用当前 Session id 与附件 id 构造 `/api/session-attachment`。Host 路由先证明 Session 日志引用了该文件，再发送字节。原生 `<video controls preload="metadata">` 提供可访问的浏览器播放；横竖屏结果保留请求比例，播放失败后下载仍可使用。全部产品文案属于 `generateVideo` locale 命名空间。

本包不发布运行时 invariant 配套入口。它只渲染持久 Session 数据，不拥有可由 Host 独立观测的状态。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [`generate_video` 工具](../../media/tool-generate-video/README.zh.md)——模型 schema、厂商轮询和 MP4 持久化
- [Session Controller](../../api/session-controller/README.zh.md#session-media-references)——附件授权与流式读取
- [工具 UI](../ui-tool/README.zh.md)——具名工具视图组合

-----

<a id="model-experience"></a>
## 模型体验

无；此包只在浏览器呈现已经持久化的工具结果。

#### KV Cache 影响

无。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **没有实时百分比**：工具生命周期不发布厂商进度，因此卡片显示不确定等待状态。
- **没有专用输入模式**：本阶段生成参数仍由模型驱动；卡片集中解决结果可信度与恢复。
- **没有自定义时间轴**：播放使用浏览器原生控件，不自行负责编解码、字幕或逐帧拖动。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

元数据经过 Session 线路，解析器必须保持防御性。不要回退到厂商 URL，也不要猜测附件 id。

</details>
