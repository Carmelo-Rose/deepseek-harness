---
description: "视频生成参数控件、可编辑的视频反推带入，以及持久播放和下载卡片。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-generate-video

[English](README.md) | 中文

## 概述

在同一个视频生成入口选择 MiniMax H3 或 Wan 3.0，设置输出参数、附上素材后直接发送，不经过聊天模型。Wan 支持参考 MP4 与可选商品图或人物图组合。两者最长十五秒；H3 在1080p下最长十秒。结果内联播放并可下载，之前的请求可带回编辑，明确发送后才再次生成。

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

在提供 `videoGeneration` Remote 和客户端资源服务的 Web 组合中，与 `ui-tool`、conversation 服务和 Session Controller 一起挂载。默认 Web bundle 已包含这些条目。

选择**视频生成**，使用模型选择、输出参数摘要和素材三个菜单。模型列表及其上限来自 Host；列表加载失败或未配置模型时，入口阻止提交并提供重新加载。参数面板包含比例、分辨率、时长、提示词模板及高级设置。从 MiniMax H3 切换到 Wan 3.0 会立即写入该模型支持的比例、分辨率和时长，素材继续保留。其他不兼容的模型切换仍会先确认再写入。无效参数阻止提交，不偷偷使用之前的值。已有描述时，提示词模板只能通过明确的替换操作覆盖。

**参考素材**按模型上限接收图片和公开音频链接。**首尾帧**将两张附图分配到不同角色。在这两种方式之间切换会分别保留各模式的素材和描述。Wan 的**参考视频**接受一个 MP4 与可选图片，可设置非负起始秒数和默认关闭的声音参考；不执行帽子重制流程，不回贴原音轨。上传或生成失败保留草稿，只有发送才会发起新的生成。

在参数面板的**生成方式**中选择**帽子视频仿拍**，使用一张帽子商品图和一段至少十秒的参考视频制作商品预览。模板固定输出 480p、10 秒，画面方向自动匹配原视频。它只替换模特头戴的帽子，手持商品保持原样；原视频有声音时保留原声。可以补充可选要求。生成的是预览，请检查头戴帽子与商品图是否一致、手持商品是否保持原样，并审看口型同步。

**用此提示词生成视频**把视频反推的可复用提示词带入输入框，不直接提交。**重新编辑**恢复已完成、失败或停止调用的提示词与支持的输出参数；图片需重新附上，音频链接需重新检查。退出模式保留草稿。发送会捕获所选模式；投递前退出会拒绝并恢复请求，之后激活不能认领更早的普通对话或反推发送。只有发送才会提交新的生成请求。撤销输入 slot 或卸载插件只释放视频生成焦点。已捕获的请求仍会在撤销后失败；新的普通发送可以继续，其他工具后来取得的焦点保持不变。

### 何时选择

需要从输入框直接生成视频，或播放普通聊天生成的视频时，选择此包。输入框请求只需视频服务商凭据，并隐藏聊天模型选择器；普通聊天中的工具调用还需配置聊天模型。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

视频 Chat node 根据日志检查点重建直接生成任务，根据工具事件重建普通 `generate_video` 调用。卡片位于 Session 时间线，不随 Turn 过程详情折叠，刷新或模型完成后仍可播放。`GenerateVideoRow` 校验持久文件元数据，再用当前 Session id 与附件 id 构造 `/api/session-attachment`。Host 路由确认 Session 日志引用了该文件后发送字节。原生视频控件保留请求比例，播放失败后仍可下载，全部产品文案属于 `generateVideo`。

输入模式通过视频 Remote 提交选中的参数和图片；Host 接收附件并记录任务检查点，不创建模型 Turn 或聊天消息。设置存储按 Session 隔离，在保留的 Session 内重挂载入口时继续保留，不跨页面刷新保存。UI 不拥有可由 Host 独立观测的状态，因此不发布运行时 invariant 配套入口。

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

无，因为输入框直接生成的任务及其结果卡片不进入模型消息，也不调用聊天模型。

#### KV Cache 影响

直接生成不修改模型请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **没有实时百分比**：工具生命周期不发布厂商进度，因此卡片显示不确定等待状态。
- **服务商任务取消**：停止会取消本地等待和下载，但不能取消服务商任务或保证退款。浏览器导航不会停止任务；Host 重启后，在恢复 Session 时将未完成任务标记为停止，不重新提交。普通聊天中的工具调用仍会让模型 Turn 等待生成完成。
- **没有自定义时间轴**：播放使用浏览器原生控件，不自行负责编解码、字幕或逐帧拖动。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

元数据经过 Session 线路，解析器必须保持防御性。不要回退到厂商 URL，也不要猜测附件 id。

</details>
