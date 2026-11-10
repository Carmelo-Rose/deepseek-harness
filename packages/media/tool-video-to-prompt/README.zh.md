---
description: "面向模型的 `video_to_prompt` 工具：经可配置的 OpenAI 兼容 omni 端点，把视频反推为逐镜头拉片表、风格总结、可复用视频生成提示词、口播文案与复刻可行性，供选择或配置视频反推的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-video-to-prompt

[English](README.md) | 中文

使用 `video_to_prompt` 可将视频转为逐镜头拉片、画面与音频风格总结、可复用视频生成提示词、口播文案与复刻可行性；答复默认为中文，可按需附带英文半区。部署未指定管理策略时，本工具与帽子参考工作流共用 `videoPromptAnalysis` 配置；管理策略可单独切换视频反推，帽子参考工作流沿用原配置。

## 概述


把 `video_to_prompt` 工具交给模型：一次调用把一段视频反推为逐镜头拉片、覆盖画面与声音的风格总结、一段可复用生成提示词、口播文案、复刻可行性判断，以及一份按生成器单次上限分段的生成计划。答复默认为中文，`bilingual` 会附带英文半区。默认使用 omni 模型，因为指令里问的是 BGM、旁白与音效，纯画面的视觉模型答不了。本地 `videoPath` 经 `ctx.fs` 读取并内嵌为 base64；超过内嵌上限的视频会带着数值与替代做法直接失败。结构化 `presentationMeta` 驱动 Web 客户端的输出模块。

## 目录

- [工具](#tool)
- [配置](#config)
- [共享分析](#shared-analysis)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="tool"></a>
## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `video_to_prompt` | `videoUrl`（http(s) 或 data URL），`videoPath`（本地文件），`focus`（可选字符串，如 转场、音乐节奏、人物动作），`view`（可选枚举：`commerce` 带货口播、`showcase` 纯展示、`narrative` 剧情叙事、`tutorial` 教程演示），`bilingual`（可选布尔） | 把视频作为 `video_url` 内容块发送给配置的 omni 模型，返回完整的分析。`videoUrl` 与 `videoPath` 恰好二选一：都不传与都传都会在任何厂商请求之前失败。`videoUrl` 原样透传给厂商；`videoPath` 经 `ctx.fs` 解析并读取后内嵌为 base64 data URL。提供 `focus` 时会在指令末尾追加一行「特别侧重」；提供 `view` 时会在指令开头追加该视角的侧重段落，两者可以复合。`bilingual` 为真时附带英文半区。 |

指令的开头两段、`逐镜头拉片`、`总结`、`可复用视频生成提示词` 三节以及整个英文半区，逐字迁移自 Mono Chrome 扩展的 `VIDEO_OMNI_PROMPT`——那份措辞是在真实短视频上验证过的，不要改写。在这份钉死核心之后追加了四节：`口播文案`（逐镜头逐字转录人声）、`复刻可行性`（整片结论加逐镜头风险）、`逐镜头生成提示词`（每镜头一句、只写看得见的、可替换主体用 `<商品>` 与 `<人物>` 占位），以及末尾一个 info-string 为 `video-spec` 的代码块，只报告画幅。

### 分享页

分享页不是视频文件：把 `https://v.douyin.com/xxx` 交给 omni 端点，拿回来的是 HTML，模型随后会把它当成视频来描述。因此当可选的 [`ctx.videoResolve`](../video-resolve/README.zh.md) seam 已挂载、且有 provider 认领该 URL 时，工具会先把它解析成字节再内嵌；解析器的字节上限由 `maxInlineBase64Bytes` 推导，因此两条路径共用同一条边界。未被认领的 URL——也就是普通直链——原样透传，`data:` URL 则根本不会送给 seam。没有挂载解析器时，URL 仍按原样透传：厂商自己的失败才是诚实的结果，工具不会假装存在一个并不存在的 seam。

### 本地文件与内嵌体积上限

`videoPath` 的读取走可选的文件系统服务（`ctx.get('fs')`），因此继承 sandbox 策略，以及 `readBytes` 在 `maxLocalBytes` 上强制的 `FS_TOO_LARGE` 上限。在没有挂载该服务的组合里传 `videoPath` 会直接失败，而不是退回裸 `node:fs`。

base64 会把负载放大约 `1.37×`（写成模块常量 `BASE64_OVERHEAD_RATIO`——这是编码本身的性质，不是部署相关的取值）。编码后体积超过 `maxInlineBase64Bytes` 的文件会带着体积、上限，以及「先传到公网可访问地址再用 videoUrl 传入」的提示失败。支持的容器为 `mp4`、`webm`、`mov`、`mkv`、`avi`；其他扩展名在读取之前就会失败。

-----

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `toolFeature` | 省略 | 仅在请求携带匹配功能标记的 Agent Turn 中启用宿主注册；省略时按普通工具注册。 |
| `baseUrl` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | OpenAI 兼容的 omni 端点基础 URL；会自动追加 `/chat/completions`。 |
| `apiKey` | 省略 | 字面量视频反推 API key。非空值优先于 `apiKeyEnv`；否则工具读取 `$apiKeyEnv`，为空时在厂商请求之前失败。 |
| `apiKeyEnv` | `VIDEO_VISION_API_KEY` | 存放视频反推 API key 的环境变量名。 |
| `model` | `qwen3.5-omni-plus` | 发起反推推理请求时使用的 omni 模型名。 |
| `maxInlineBase64Bytes` | `10000000`（10 MB） | 内嵌 base64 视频的请求体上限；编码后更大的负载会直接失败。默认值就是 DashScope 自己对 base64 视频的上限，所以用的是十进制 MB 而不是 MiB；把它调大换不来更大的视频，只会把拒绝从本工具挪到厂商那边。同样的模型走公网 URL 时上限是 2GB。 |
| `maxLocalBytes` | `104857600`（100 MiB） | `videoPath` 读取的上限，传给 `FileSystem.readBytes`。 |
| `maxTokens` | `4096` | 补全 token 上限；带拉片表的答复比图片提示词长得多，`bilingual` 还会再翻一倍。 |
| `timeoutMs` | `180000` | 协作式工具调用预算（毫秒），作为 `ToolDefinition.timeoutMs` 附加。 |

```yaml
- id: tool-video-to-prompt
  name: '@deepseek-ai/dsh-tool-video-to-prompt'
  config:
    baseUrl: https://dashscope.aliyuncs.com/compatible-mode/v1
    model: qwen3.5-omni-plus
    apiKeyEnv: DASHSCOPE_API_KEY
```

把 `baseUrl` 与 `model` 指向另一个 OpenAI 兼容网关只需改一行，但该端点必须接受 `video_url` 内容块，理解音轨的模型才能分析音频相关段落；仅理解画面的模型须设置 `supportsAudio: false`。

<a id="shared-analysis"></a>
### 共享分析

`videoPromptAnalysis` 同时服务此工具和[帽子参考工作流](../tool-generate-video/README.zh.md#hat-reference-template)，使用相同部署端点、密钥、模型与超时。`supportsAudio` 默认 true，仅理解画面的模型须设置 false，使普通反推把音频段落标为未分析。Web 配置默认使用 `DASHSCOPE_API_KEY`；要选择其他密钥环境变量，可在 profile 补丁中设置 `apiKeyEnv`。`VIDEO_VISION_BASE_URL`、`VIDEO_VISION_MODEL` 和 `VIDEO_VISION_SUPPORTS_AUDIO=false` 可覆盖端点、模型与音频能力；未覆盖时保留 DashScope 默认配置。帽子分析同时读取原视频片段和产品图，返回经校验的动作与产品计划；音频从原文件回贴，不依靠推断。计划会在提交生图或生视频之前，按 `maxInlineBase64Bytes` 校验内嵌分析片段。

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

模型看到生成的 [`video_to_prompt` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-video-to-prompt)。 配置 `toolFeature` 后，仅请求选中的 Agent Turn 可见此 schema；普通输入、Turn 结束和卸载会撤销访问。参见[功能工具注册](../../core/tools/README.zh.md)。

#### Token 影响

工具已注册且未被裁剪时，每次请求承担固定的 schema 开销。

#### KV Cache 影响

schema 不变时前缀稳定。配置驱动的 `timeoutMs` 变化或插件生命周期变动，可能从第一个变化的 schema token 起使复用失效。

### 工具结果

#### 模型看到什么

调用成功时，返回完整的分析纯文本（`render` 投影），与厂商产出完全一致，并直接结束当前轮次，不再请求会话模型。Web 卡片直接展示拉片表、总结与复制按钮。失败时，描述要求它转述错误并停下，而不是转头用 `web_fetch` 或 shell 自己去抓页面。持久化的 `tool/result.meta` 只承载结构化投影（`shots`、`storyboard`、`summary`、`reusablePrompt`、`script`、`feasibility`、`aspect`、`groups`）与紧凑的来源标签——绝不承载内嵌本地文件时用的兆字节级 `data:` URL，那会让工具卡片卡在 WebSocket mux 后面一直转圈。缺少 API key、来源参数不是恰好一个、容器不受支持、负载超过内嵌上限、缺少文件系统服务、厂商非 2xx、响应体不可解析或非法 JSON、补全为空，都会返回 `Error: <message>`，registry 将该次调用标记为 `isError`，会话模型仍可继续。中断（abort）原样抛出，因此取消不会被改写成厂商故障。请求设置 `redirect: 'error'`，因此发生重定向的厂商端点会直接失败，而不是静默跟随。

#### Token 影响

只有保留下来的结果或错误增加 token；在压缩之前会被重复发送。完整的拉片明显大于图片提示词，`bilingual` 还会再翻一倍——请按每次调用 `maxTokens` 量级的结果文本来预算。

#### KV Cache 影响

追加式；结果跟在可复用的请求前缀之后，不会使已有的 KV cache 条目失效。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **没有对象存储上传 seam**：base64 后体积超过 `maxInlineBase64Bytes` 的本地视频根本无法分析——工具直接失败，并要求用户自己托管该文件。上游 Mono 扩展用 veFaaS 签发预签名 URL 加 TOS 对象存储解决了这一点，本次没有迁移，因为 dsh 没有对象存储。自然的形态是一个 `ctx.mediaUpload` Service Definition，只在存在对象存储的地方挂载 provider；`inlineLocalVideo()` 是唯一会调用它的 seam。
- **音频段落依赖 omni 模型**：指令要求逐镜头给出 BGM、旁白与音效。纯画面的视觉模型同样能注册并返回文本，但这些单元格会是空的或编造的。针对这类模型的抽帧降级路径（用 ffmpeg 抽关键帧后复用已有的图片链路）尚未实现。
- **分享链接解析只支持抖音，且是可选的**：它需要 `ctx.videoResolve` seam 加一个 provider。[`dsh-video-resolve-douyin`](../video-resolve-douyin/README.zh.md) 提供了一个；小红书与 B 站没有，它们的链接会未经解析直达厂商。
- **从 composer 附件进来的视频同样受内嵌上限约束**：附件视频会上传，并以执行世界路径到达模型，也就是以 `videoPath` 进入本工具——因此 `maxInlineBase64Bytes` 上限与其他本地文件完全一样地生效。
- **长视频不分段**：超过模型时长上限的视频不会被切段再合并；厂商自身的上限就是上限。
- **容错解析，而非结构保证**：`presentationMeta` 是从自由格式的厂商文本里解析出来的。格式漂移会降级为 `shots: []`，末尾 `video-spec` 代码块漂移会降级为 `aspect: ''`，时长单元格缺数字会让分段计划降级为 `groups: []`——都不会让整次调用失败，因为完整答复本身已经是模型可见的结果。
- **必须配置凭据**：`apiKey` 或配置的 `$apiKeyEnv` 必须非空。两者都不可用时，工具在联系端点之前就失败。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

共享的 `videoPromptAnalysis` 服务负责视频反推和帽子规划共用的端点与请求设置。它委托 `dsh-prompt-reverse` 传输请求，并直接提供 `video_url` 内容块，因为 OpenAI 兼容 SDK 的消息模型不包含这种内容块。

`src/prompt.ts` 里被钉住的模型可见文本——开头两段、`逐镜头拉片`、`总结`、`可复用视频生成提示词` 与整个英文半区——逐字迁移自 Mono，不要改写；正是这份措辞在生产使用中产出了可用的拉片结果。追加的四节与四段视角侧重文本是本仓自己的措辞。`src/parse.ts` 拥有施加在解析结果上的全部上界（`MAX_SHOTS`、`MAX_CELL_CHARS`、`MAX_SECTION_CHARS`、`MAX_STORYBOARD_CHARS`、`MAX_SHOT_PROMPT_CHARS`、`MAX_GROUPS`、`MAX_GROUP_PROMPT_CHARS`），因为该值会被持久化进 session log 并穿过 WebSocket mux。它把答复切成 `storyboard` 与 `summary` 的位置迁移自 Mono 的 `splitVideoBlock`（`src/popup/workflow-video.js`）——切在第一个总结类小标题上，因此可复用提示词跟着总结走；追加各节由 `SUMMARY_ENDINGS` 结束该块，使总结保持卡片复制按钮交出的那一段。分段生成计划同样归 `parse.ts`：分组是拉片表时长对生成器单次时长上限（`MAX_GROUP_SECONDS`，镜像而非调参）的纯函数，交给模型计算等于制造第二个真相源。末尾的 spec 块先按它的 `video-spec` info-string 认领、再按内容认领，因为一次真实 omni 调用用普通 `json` 围栏作答；只有能校验通过的块才会被摘除，所以无关的代码块留在答复里。

不发布运行时不变式伴生入口；该包只注册一个无状态工具，除工具 registry 自身的契约外没有独立的事件序列或可变数据关系。

</details>
