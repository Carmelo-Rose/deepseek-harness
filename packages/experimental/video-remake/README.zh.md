---
description: "Baoluo 人工视频复刻的提交和交付卡片。"
kind: package-reference
---

# @deepseek-ai/dsh-video-remake

[English](README.md) | 中文

## 概述

Baoluo 的可选扩展。允许同事提交视频复刻任务，在原会话收到成片文件名和共享目录。负责人查看任务后，在本机 Codex 项目中启动复刻。

## 使用本包

当 Gateway 开启视频复刻功能时，将本包加载到 Baoluo 租户的 Web 组合中。Gateway 检查哪些账号可以提交和处理任务。点开已启用的「视频生成」或「视频复刻」快捷入口，选择「换产品」或「换人、换产品」。在输入区添加原视频和所需参考图，可选填补充要求，再点输入框的发送按钮。会话显示「处理中」。Host 受理时将未命名的会话命名为 `视频复刻 - MMDD`。负责人确认交付后，会话出现包含文件名和「复制路径」操作的消息。

## 模型体验

Gateway 在负责人待办中保存原始素材和要求。Host 将状态、最终文件名和共享目录写成可跳过的插件记录。记录用于界面展示，不进入模型输入，也不启动模型轮次。

## 开发说明

Gateway 调用原租户 Host 的 `POST /api/internal/video-remake/events`。Host 使用租户进程密钥 `DSH_GATEWAY_SHARE_TOKEN` 和消息 `video-remake-event-v1` 做 HMAC-SHA256，核对请求的 Bearer 凭据。处理函数只查找已有的 Session，日志刷盘后才返回成功。重试同一提交或交付时保留卡片原位置。Baoluo 租户环境之外不注册此路由。
