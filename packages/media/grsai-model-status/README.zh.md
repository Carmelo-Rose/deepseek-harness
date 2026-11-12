---
description: "按每日计划同步 Grsai 图片模型维护公告，在 Image2 展示状态，并拒绝公告维护线路的新生成请求。"
kind: "package-reference"
---

# @deepseek-ai/dsh-grsai-model-status

[English](README.md) | 中文

## 概述

在租户生成前展示 Grsai 公布的图片模型维护状态。监控在启动时和配置的当地时间读取匿名官网目录，读取失败时重试，不生成付费图片。Image2 在当前供应商线路的模型名旁标注已公告的维护。有效的维护公告阻止新生成；检查失败或数据过期时状态变为未知，并允许请求。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

与 `image-generation` 一起挂载；将 `generationBaseUrl` 设为该内核实际配置的供应商基础 URL。[内置 Web 和 Desktop profile](../../../docs/user/grsai-model-status.zh.md) 在配置 `MONO_IMAGE_BASE_URL` 后启用监控，将每日检查设为 `Asia/Shanghai` 的 09:00、13:00、16:00，与使用中国标准时间的服务机一致。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `generationBaseUrl` | 必填 | 仅阻止此供应商 URL 上的新生成。 |
| `catalogUrl` | `https://eb.grsaiapi.com/client/serverGrsai/getModelListV2` | 供应商模型页面使用的匿名 POST 接口。 |
| `sourceUrl` | `https://grsai.ai/zh/dashboard/models` | 观察结果中携带的公开参考页面。 |
| `timeZone` | Host 时区 | 每日检查使用的 IANA 时区。 |
| `dailyTimes` | `09:00`, `13:00`, `16:00` | 非空的当地 HH:mm 时间列表；合并重复项。 |
| `timeoutMs` | `15000` | 单次目录请求的时限，包含读取响应正文。 |
| `staleAfterMs` | `86400000` | 成功检查结果超过此时长后变为未知。 |
| `retryDelayMs` | `60000` | 检查失败后到重试之间的等待时间。 |
| `maxRetries` | `5` | 检查失败后的重试次数，用完后等待下一次每日检查；`0` 表示不重试。 |

`snapshot()` 读取时不访问供应商。`./types` 导出的 `GrsaiModelStatusSnapshot` 和 `GrsaiModelStatus` 描述图片模型公告、最后成功检查时间、有效性和下一次计划检查时间。`available` 表示供应商未标维护，不表示生成探测成功。目录缺少的图片模型状态为未知。

Image2 模型选择器在模型名同一行以扳手 emoji 标注有效的维护，并禁用该线路。正常模型只显示名称；选择器不展示供应商说明、检查时间戳或公告链接。Host 准入同样拒绝这些线路的直接工具调用、重试和新任务。已提交任务的恢复不经过准入。检查失败时保留上次成功同步时间，但标记结果为未知；过期公告不阻止生成。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

目录解码器验证 `code`、`data.list`、模型名称、`closeModel` 和 `maintenance`。它接受与供应商页面一致的布尔、数字和字符串关闭标记，拒绝重复的图片模型名称及缺少状态的字段，并排除文本和视频模型。检查互不重叠。单个定时器等待下一次当地检查时间；延迟唤醒时只检查一次，然后安排未来的检查，不逐次补跑错过的时间点。检查失败后定时器改为等待重试，除非重试次数已用完或每日检查时间更早。等待每日检查时恢复重试次数，启动也不等待重试。时钟回拨时保留原有目标。卸载时取消定时器、中止并等待请求结束，同时移除准入监听。

</details>

<a id="model-experience"></a>
## 模型体验

### 生成准入

#### 模型看到什么

消费工具 `generate_image` 报告被拒绝模型的维护说明。监控不注册提示词或 schema；目录观察不进入 Session 上下文。

#### Token 影响

只有消费工具保留的维护错误增加 token；定时检查不发起模型请求。

#### KV Cache 影响

监控不改变请求前缀。被拒绝的生成仅通过消费工具保留其错误结果。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- Host 必须持续运行才能按时检查。启动时立即同步；重启之间不持久化观察结果。
- 目录接口属于供应商官网页面，并非已文档化的状态 API。响应改变时状态变为未知，直到更新解码器。
- 每日三次检查可能错过检查间隔内的公告。监控不从生成错误推断维护，不检查账号余额，也不执行付费探测。

<a id="dev-note"></a>
### 开发备注

无。
