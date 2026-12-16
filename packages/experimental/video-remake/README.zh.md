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

在 Baoluo 租户的 Web 组合中加载本包并开启视频复刻。点开已启用的「视频生成」后选择「视频复刻」。选择「换产品」「换人」或「换人、换产品」，添加必需的素材后点「发送」。换人模式保留原视频中的产品。Host 受理时将未命名的会话命名为 `视频复刻 - MMDD`。

复刻工作台的快捷素材架只显示素材库中设为常用的素材。你可以在工作台搜索其他素材，也可以点击各素材架上的「更多原视频」「更多图片」或空架上的「从「库」选取」按钮打开素材库。

工作台使用来源和素材 ID 共同识别素材，因此不同来源中的相同路径互不混淆。

文件可通过左下角「上传附件」添加，也可拖入对应素材槽位、输入框或页面空白处。视频进入原视频槽位；换人、换产品模式下，识别到人物的图片进入人物图槽位，其余图片进入产品图槽位。单一替换模式的图片直接进入对应槽位。直接拖入槽位时使用指定槽位。图片可在两个槽位之间移动；识别失败时保留图片，支持重试或手动指定槽位。

原会话的工单卡片并排显示原视频和每类替换素材的首张图片。点击文件名可查看其他已提交的素材。编辑时布局不变，保存前可预览本地替换文件。窄屏下预览纵向排列。开启减少动态效果后，卡片入场和进度过渡动画关闭。

开工前可在原会话取消工单。若负责人同时开始制作，Gateway 只接受先确认的操作，两端卡片显示同一结果。支持修订的工单还可点「编辑工单」修改模式、补充要求或素材，保存后单号不变。

工单进入指定负责人工作区的 `YYYY-MM-DD` 会话。任务卡把素材预览和制作操作并排展示。选择去字幕补绘所用的机器，再点「开始制作」。Gateway 锁定卡片当前显示的版本，浏览器随后复制该版本的任务提示词。如果复制失败，可以在已开工的工单上点「重新复制任务提示词」。

点「素材目录」或「交付目录」可通过 Baoluo 目录打开组件进入 Windows 文件资源管理器。素材目录对应卡片当前显示的工单版本，交付目录存放该租户验收通过的成片。任务卡还支持回复、拒接和确认交付。已交付及已拒接的任务卡会自动收起。

Gateway 找到成片与对应交付记录后，打开的任务卡显示「已完工，待交付」。负责人点「交付成片」确认交付。

原会话显示进度和管理员回复。交付后，点视频预览即可原位播放。播放失败时可重试或复制成片路径。页面打开时，短提示可以跳到交付卡。原会话行保留「已交付」标签，直到交付卡进入视野。

返修功能上线后交付的成片，可从最新一版发起返修。请写明字幕时机、片段音量等具体修改点。更换产品、人物或参考视频请另开工单。原负责人开始返修前，可补充修改点或撤回本轮返修。

原负责人在原工作区收到返修任务、原始素材和上一版成片。开始返修后，本轮修改点锁定。返修期间仍可查看最近一次成功交付的成片。撤回或拒接后，可针对同一版重新发起返修。新版交付成功后，原会话只展示新版，可针对新版再提一轮。

<a id="dev-note"></a>
## 开发备注

Gateway 通过原租户 Host 的 `POST /api/internal/video-remake/events` 和指定负责人 Host 的 `POST /api/internal/video-remake/operator-events` 同步任务进度。两条路由均用 `DSH_GATEWAY_SHARE_TOKEN` 和 `video-remake-event-v1` 做 HMAC-SHA256。负责人回调收到工作区 ID 和按 Gateway 所在机器时区确定的受理日期，写入 `video-remake-YYYY-MM-DD` 并在 Session 日志写盘后确认。相同请求重试时保留卡片原位置。拒接会先结束 Gateway 中的任务，再通过现有重试队列同步到两端 Host。两条路由均依赖 Baoluo 租户环境。

原租户 Host 在日志写盘后返回交付记录的序号，Gateway 收到确认后保存未读回执。Web 客户端按序号加载并定位交付卡，再以提交人的登录身份向 Gateway 确认已读。

对于支持修订的工单，Gateway 发送带版本的提交、更新和开工记录。重试回调或发布新版会更新原卡并保留历史回复。交付确认仍关联原会话和交付事件的序号。

每轮返修使用独立单号。`repair` 记录原单、目标成片所属工单、成片版本和本次修订的修改点。Gateway 只在交付时递增 `deliveryVersion`，缺少该字段的历史成片仍可查看。`cancelled` 表示普通工单取消或本轮返修撤回，接单端同步移除对应待办。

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
