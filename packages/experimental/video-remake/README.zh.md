---
description: "Baoluo 人工视频复刻的提交和交付卡片。"
kind: package-reference
---

# @deepseek-ai/dsh-video-remake

[English](README.md) | 中文

## 概述

Baoluo 的可选扩展。允许同事提交视频复刻任务，在原会话收到成片文件名和共享目录。负责人查看任务后，在本机 Codex 项目中启动复刻。

## 目录

- [使用本包](#use-this-package)
- [开发备注](#dev-note)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

在 Baoluo 租户的 Web 组合中加载本包并开启视频复刻。点开已启用的「视频生成」后选择「视频复刻」，可切换「换产品」「换人」或「换人、换产品」，切回「视频生成」，或直接点击关闭退出。添加原视频和所需参考图，可选填补充要求，再点「发送」。换人模式保留原视频中的产品，只需人物图，无需产品图。会话显示「处理中」。Host 受理时将未命名的会话命名为 `视频复刻 - MMDD`。

文件可通过左下角「上传附件」添加，也可拖入对应素材槽位、输入框或页面空白处。视频进入原视频槽位；换人、换产品模式下，识别到人物的图片进入人物图槽位，其余图片进入产品图槽位。单一替换模式的图片直接进入对应槽位。直接拖入槽位时使用指定槽位。图片可在两个槽位之间移动；识别失败时保留图片，支持重试或手动指定槽位。

新任务进入指定负责人工作区的 `YYYY-MM-DD` 会话。任务卡优先显示租户配置的显示名。展开后可查看完整产品图和原视频画面，点击画面即可原位播放。复制任务提示词前，可选择去字幕补绘使用服务机或开发机，初始选中服务机。选择会改变提示词，负责人仍需在视频复刻流程中执行。任务卡还支持复制路径、回复提交者及交付验收通过的成片。点「拒接」并确认后，该任务退出待交付统计。已交付和已拒接的任务卡自动收起，可在会话中展开查看。浏览器标签页只统计未归档会话的待交付任务和未读交付回执。

Gateway 确认成片和对应交付记录后，打开的任务卡自动显示「已完工，待交付」。此前交付按钮仍可使用；负责人仍需点击按钮交付。

原会话的状态卡显示任务进度或「已拒接」，并保留管理员回复。交付后，点击交付卡内的视频画面即可原位播放。播放失败时可在卡片内重试，也可复制路径查看成片。页面打开时，短提示可以跳到交付卡。即使交付时网页关闭，原会话行也会保留「已交付」标签，直到交付卡进入视野。

<a id="dev-note"></a>
## 开发备注

Gateway 通过原租户 Host 的 `POST /api/internal/video-remake/events` 和指定负责人 Host 的 `POST /api/internal/video-remake/operator-events` 同步任务进度。两条路由均用 `DSH_GATEWAY_SHARE_TOKEN` 和 `video-remake-event-v1` 做 HMAC-SHA256。负责人回调收到工作区 ID 和按 Gateway 所在机器时区确定的受理日期，写入 `video-remake-YYYY-MM-DD` 并在 Session 日志写盘后确认。相同请求重试时保留卡片原位置。拒接会先结束 Gateway 中的任务，再通过现有重试队列同步到两端 Host。两条路由均依赖 Baoluo 租户环境。

原租户 Host 在日志写盘后返回交付记录的序号，Gateway 收到确认后保存未读回执。Web 客户端按序号加载并定位交付卡，再以提交人的登录身份向 Gateway 确认已读。

图片分类使用仅限所有者访问的 Host 路由 `/api/remake-image-classification`。Host 先将原图保存为附件，并将可重建的模型输入写入 Session 日志，再将图片发送给视觉服务。默认复用商品套图的 `PRODUCT_ANGLE_VISION_BASE_URL`、`PRODUCT_ANGLE_VISION_MODEL` 和 `DEEPSEEK_API_KEY`；没有配置地址和模型时使用 `https://api.deepseek.com` 和 `deepseek-flash`。网关的 `productAngle` 模型策略有指定时使用该策略及其凭据。`visionBaseUrl`、`visionModel`、`visionApiKeyEnv`、`visionTimeoutMs` 和 `visionMaxImageBytes` 可配置服务地址、模型、凭据环境变量、超时和图片大小上限，超时和大小默认分别为 30 秒和 10 MiB。用户点击发送前图片会传给服务提供方；Session 日志不含凭据。缺少凭据或服务失败时保留图片，支持重试或手动指定槽位。

<a id="model-experience"></a>
## 模型体验

### 图片分类请求

#### 模型看到的内容

每次分类请求把原图和这条固定指令发送给配置的视觉模型。请求前，Session 记录模型、服务地址、指令、`temperature` `0`、`maxTokens` `64`、关闭思考的设置、媒体类型和原图附件。凭据、租户状态和负责人卡片不进入模型输入。

##### 人物或产品指令

```markdown
Is any human person visible in this image? Reply with only PERSON or PRODUCT. If any person is visible, choose PERSON; otherwise choose PRODUCT.
```

#### Token 影响

每张获准的图片发起一次请求，包含固定指令和一张图。可重建的输入保留在 Session 日志中，不进入会话模型的上下文。

#### KV Cache 影响

独立的模型请求。分类不共享、也不使会话请求前缀失效。交付不会追加模型输入。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **人工完成** — 负责人在本地 `video_edit_learning` 流程中制作成片并写入 `delivery.json`，再点「交付」；本包不执行复刻。
