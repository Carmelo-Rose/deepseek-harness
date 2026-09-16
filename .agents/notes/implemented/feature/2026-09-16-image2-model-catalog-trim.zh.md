# Agent Note: Image2 目录裁到 GPT Image 2.5 与 Sunburst

Status: implemented

[English](2026-09-16-image2-model-catalog-trim.md) | 中文

## 问题

Image2 曾暴露五个 MONO_IMAGE UI 模型（`gpt-image-2`、`gpt-image-2.5`、`gpt-image-2.5-flare`、`gpt-image-2.5-sunburst`、`nano-banana-2`）。产品要去掉其中三个，且不引入第二家厂商。

## 决策

只保留两个 UI 模型：`gpt-image-2.5`（默认、仅标准档）与 `gpt-image-2.5-sunburst`（仅高清、`2K`/`4K`、带 effort 浮层）。从 Image2 目录移除：`gpt-image-2`、`gpt-image-2.5-flare`、`nano-banana-2`。内核 `DEFAULT_MODEL` 为 `gpt-image-2.5`。不稳定模型降级目标仅 `gpt-image-2.5`。Gateway member/tenant 只允许 `gpt-image-2.5`；admin 允许剩余两模型及高清 `2K`/`4K`。透明底图模板仍走 sunburst HD 4K。

一度尝试过的 Seedream/Ark 双厂商已在发版前撤回；Image2 仍只走 MONO_IMAGE。工作区 `image2_history` 升到域版本 3，仍携带退役选择（含 Seedream）的行在打开时会被拒；本地介质需删除或清洗。域声明 `invalidRecords: 'backup-and-skip'`，后端能挪开文档时，单条坏记录不会拖垮启动。

## 替代方案

**在裁剪之外再加火山 Ark Seedream。** 本次不做——产品只保留目录裁剪。

**菜单隐藏 `gpt-image-2` 但仍作默认。** 否决——隐藏默认仍会被省略选择与 regenerate 回退打出去。

## 后果

历史行若仍携带已移除 UI 模型，regenerate 时会像其它退役模型一样在权益/选择校验上失败。内核仍可接受 Image2 UI 目录以外的厂商模型字符串（例如显式 `gpt-image-2` 的工具调用），只要部署权益允许。

## 测试

`packages/media/image2-mode` 与 `packages/client/ui-image2` 的模型/权益测试钉死两模型目录。Gateway 权益夹具与 `docs/entitlement-catalog.json` 仅列 `gpt-image-2.5` / `gpt-image-2.5-sunburst`，高清为 `2K`/`4K`。
