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

在 Baoluo 租户的 Web 组合中加载本包并开启视频复刻。点开已启用的「视频生成」，选「视频复刻」，再选「换产品」或「换人、换产品」。添加原视频和所需参考图，可选填补充要求，再点「发送」。会话显示「处理中」。Host 受理时将未命名的会话命名为 `视频复刻 - MMDD`。

新任务进入指定负责人工作区的 `YYYY-MM-DD` 会话。负责人查看素材，复制任务提示词，手动启动本地 `video_edit_learning` 流程。租户任务标明共享工作目录、交付目录和 Grsai 密钥归属，不包含密钥原文。共享工作目录不可用时，卡片显示素材准备中，Gateway 会自动重试。验收通过的文件放入交付目录后，本地流程记录终稿文件名，负责人点「交付」。

原会话显示「视频复刻已交付」，提供「播放预览」和「复制路径」。页面打开时，短提示可以跳到交付卡。即使交付时网页关闭，会话也会保留未读，直到交付卡进入视野。预览暂时不可用时，仍可复制路径查看成片。

<a id="dev-note"></a>
## 开发备注

Gateway 调用原租户 Host 的 `POST /api/internal/video-remake/events`，并调用指定负责人 Host 的 `POST /api/internal/video-remake/operator-events`。两条路由均用 `DSH_GATEWAY_SHARE_TOKEN` 和 `video-remake-event-v1` 做 HMAC-SHA256。负责人回调收到工作区 ID 和按 Gateway 所在机器时区确定的受理日期，在该工作区打开或创建 `video-remake-YYYY-MM-DD`，待 Session 日志写盘后确认。相同请求重试时保留卡片原位置。两条路由均依赖 Baoluo 租户环境。

原租户 Host 在日志写盘后返回交付记录的序号，Gateway 收到确认后保存未读回执。Web 客户端按序号加载并定位交付卡，再以提交人的登录身份向 Gateway 确认已读。

<a id="model-experience"></a>
## 模型体验

无；租户状态和负责人卡片是可跳过的展示记录，交付时不写入模型输入，也不启动模型轮次。

#### KV 缓存影响

无；这些记录不进入模型请求，交付也不会追加模型输入。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **人工完成** — 负责人在本地 `video_edit_learning` 流程中制作成片并写入 `delivery.json`，再点「交付」；本包不执行复刻。
