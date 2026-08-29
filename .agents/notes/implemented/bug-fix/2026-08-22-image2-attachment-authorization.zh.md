# Agent Note: Image2 附件授权

Status: implemented

[English](2026-08-22-image2-attachment-authorization.md) | 中文

## Problem

Image2 生成会保存已验证的图片附件，并在 `image2/job-*` 事件中记录其引用。会话附件接口只有在会话日志中找到请求的引用后才会授权读取。原有扫描器识别消息和工具结果内容，却不识别 Image2 任务快照，因此浏览器无法读取已经由服务端保存的图片。

## Decision

`packages/api/session-controller/src/commands.ts` 仅对 `image2/job-*` 事件识别 `snapshot.slots[].image` 中的图片引用，并对 generate_image 画廊识别 `tool/result` 的 `meta.images`。会话附件接口因此只会为当前会话持久化历史中记录的确切附件 ID 返回图片。

## Alternatives considered

**直接使用厂商图片 URL。** 这会绕过私有附件存储、会话授权、内容校验和持久化本地历史。

**扫描任意事件对象中的 `image` 字段。** 这会让无关事件负载在没有明确事件类型约束的情况下获得附件读取授权。

## Consequences

Image2 结果卡片与其他会话图片视图一样加载经过验证并保存在本地的图片字节。Image2 的进度和结束事件可以授权其记录的结果图片引用；无关事件字段不能授权读取。

## Testing

`packages/api/session-controller/tests/commands-queue-attachment.host.spec.ts` 验证了会话附件接口可返回 `image2/job-end` 快照或 generate_image `tool/result` 画廊所引用附件的字节数据。
