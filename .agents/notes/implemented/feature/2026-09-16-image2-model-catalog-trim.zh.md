# Agent Note: Image2 目录不含 Flare 与 Nano Banana 2

Status: implemented

[English](2026-09-16-image2-model-catalog-trim.md) | 中文

## 问题

Image2 保持精简的单厂商目录。当前排除 `gpt-image-2.5-flare` 与 `nano-banana-2`；[GPT Image 2 路由](2026-10-01-image2-gpt-image-2-restoration.zh.md)记录了恢复的标准档与 4K 选项。

## 决策

Image2 继续使用 MONO_IMAGE，并保留 `gpt-image-2.5` 作为默认模型和不稳定模型的降级目标。`gpt-image-2.5-flare` 与 `nano-banana-2` 仍不在主目录中。[GPT Image 2.6](2026-11-06-image2-gpt-image-2-6.zh.md) 以高清 1K 进入目录。透明底图模板使用 Sunburst 高清 4K。部署侧权益策略决定每个账号能使用哪些目录模型与高清尺寸。

一度尝试过的 Seedream/Ark 双厂商已在发版前撤回；Image2 仍只走 MONO_IMAGE。工作区 `image2_history` 升到域版本 3，仍携带退役选择（含 Seedream）的行在打开时会被拒；本地介质需删除或清洗。域声明 `invalidRecords: 'backup-and-skip'`，后端能挪开文档时，单条坏记录不会拖垮启动。

## 替代方案

**在裁剪之外再加火山 Ark Seedream。** 本次不做——产品只保留目录裁剪。

**裁剪目录时再加入另一家厂商。** 否决——Image2 继续使用现有 MONO_IMAGE 提供方。

## 后果

仍携带 Flare、Nano Banana 2 或其他退役 UI 模型的历史行会在 regenerate 时校验失败。只要部署权益允许，内核仍接受 Image2 UI 目录之外的厂商模型字符串。

## 测试

`packages/media/image2-mode` 与 `packages/client/ui-image2` 维护模型与权益行为。生成的权益目录从共享 Image2 类型读取模型和高清尺寸词汇。
