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

在 Baoluo 租户的 Web 组合中加载本包并开启视频复刻。点开已启用的「视频生成」后选择「视频复刻」，可在对称的两段式控件中切换「换产品」或「换人、换产品」，切回「视频生成」，或直接点击关闭退出。添加原视频和所需参考图，可选填补充要求，再点「发送」。会话显示「处理中」。Host 受理时将未命名的会话命名为 `视频复刻 - MMDD`。

文件可通过左下角「上传附件」添加，也可拖入对应素材槽位、输入框或页面空白处。视频进入原视频槽位；换人、换产品模式下，识别到人物的图片进入人物图槽位，其余图片进入产品图槽位。直接拖入槽位时使用指定槽位。图片可在两个槽位之间移动；识别失败时保留图片，支持重试或手动指定槽位。

新任务进入指定负责人工作区的 `YYYY-MM-DD` 会话，底部以当日计数与状态筛选栏替代普通输入框。该会话行会显示「待交付 N」标签直到任务全部交付；页面打开时收到新任务会弹出短提示并跳转到对应会话，浏览器标签页也会显示 `(N)` 标题前缀和图标红点。每张工单卡片支持图片缩略图灯箱放大、原视频页内或新窗口播放、单行路径一键复制、向提交租户同步发送回复、复制任务提示词及确认交付。已交付的卡片自动收起，可以展开查看详情。

原会话展示三步状态卡（「已提交」「制作中」「已交付」）及管理员同步回复，交付后显示「视频复刻已交付」卡片，提供「播放预览」和紧凑路径复制。页面打开时，短提示可以跳到交付卡。即使交付时网页关闭，原会话行也会保留「已交付」标签并在浏览器标签页提示未读，直到交付卡进入视野。预览暂时不可用时，仍可复制路径查看成片。

<a id="dev-note"></a>
## 开发备注

Gateway 调用原租户 Host 的 `POST /api/internal/video-remake/events` 与指定负责人 Host 的 `POST /api/internal/video-remake/operator-events`，传递提交、交付及 `stage: 'reply'` 回复记录（含 `replyId`、`message`、`repliedAt` 与可选 `sender`）。两条路由均用 `DSH_GATEWAY_SHARE_TOKEN` 和 `video-remake-event-v1` 做 HMAC-SHA256。负责人回调收到工作区 ID 和按 Gateway 所在机器时区确定的受理日期，在该工作区打开或创建 `video-remake-YYYY-MM-DD`，待 Session 日志写盘后确认。相同请求重试时保留卡片原位置。两条路由均依赖 Baoluo 租户环境。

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
