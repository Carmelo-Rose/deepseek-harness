---
kind: upgrade-guide
description: "Web 媒体模型工具要求匹配的请求功能标记，不再由所有会话继承。"
---

# 媒体工具归属于功能请求

[English](guide.md) | 中文

## 变更

v0.2.1-alpha.2 的 Web 媒体 overlay 将图片生成、视频生成、图片反推和视频反推注册为全局模型工具，普通聊天和筛款请求都会继承。下一版本使这些模型工具保持休眠，直到请求明确选择对应功能。默认 Web bundle 提供图片和视频反推功能；Image2 与视频生成继续使用直接服务。

Web 输入框将选中的反推功能随提交消息记录。对应工具在该 Agent Turn 的后续步骤中保持可用。普通用户消息被取出执行、Turn 结束或 Agent 卸载时，访问会被撤销。委派的子 Agent 不继承该选择。不可用的功能请求会在接收前失败，不会转为普通请求执行。

## 迁移

1. 更新复制过的部署 overlay，包括 Baoluo Gateway 的共享租户补丁。在对应工具配置中添加 `toolFeature: image_to_prompt` 和 `toolFeature: video_to_prompt`。需要模型驱动生成时，在对应配置中添加 `toolFeature: generate_image` 和 `toolFeature: generate_video`；视频模型工具保留 `registerTool: true`。补丁会替换整个 config，因此须保留端点、模型和凭据设置。[media-tools 示例](../../../../examples/web-cordis/media-tools.cordis.yml)提供完整的按功能启用组合。Web bundle 已有反推工具行：按 id 修改这些行，不再重复插入。
2. 保留禁用不可用工具的角色 overlay。工具启用不会绕过继承的工具过滤规则或角色组合。视频分析 provider 在模型工具休眠时仍为帽子参考工作流保持挂载。
3. 直接调用 `session.prompt` 的客户端可传入可选的 `toolFeature` 字段。普通请求省略此字段。选择目标 Agent 组合中已注册的功能；未知或不可用的功能返回 `session/tool-feature-unavailable`。已有客户端省略该字段时，仍按普通请求发送。
4. 确认普通聊天与 1688 筛款的工具 schema 样本不含四个媒体工具。图片反推 Turn 在这四个工具中仅包含 `image_to_prompt`；视频反推 Turn 仅包含 `video_to_prompt`。确认下一条普通请求移除该工具，并确认 Image2、直接视频生成与帽子参考分析仍可用。
