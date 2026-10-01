# Agent Note: 在 Image2 中恢复 GPT Image 2

Status: implemented

[English](2026-10-01-image2-gpt-image-2-restoration.md) | 中文

## 问题

Image2 目录需要向已获得相应权益的用户开放现有 GPT Image 2 标准与 4K 路由。

## 决策

Image2 模型菜单在 `gpt-image-2.5` 与 `gpt-image-2.5-sunburst` 旁加入 `gpt-image-2`。GPT Image 2 标准档解析为 `gpt-image-2`；高清 4K 解析为 `gpt-image-2-vip`，并将厂商 `quality` 字段默认设为 `medium`。默认仍为 GPT Image 2.5 标准档。Flare 与 Nano Banana 2 仍不进入主菜单；之前的目录决策见[此处](2026-09-16-image2-model-catalog-trim.zh.md)。

挂载权益策略的账号只有在 `image2.model` 允许 GPT Image 2 时才会看到该模型；只有在 `image2.hdSize` 允许 `4K` 时才会看到高清档。image2 历史域继续使用版本 3，因为接受的选择值增加了，但存储字段没有改变。原 Session 事件的 `model` 字段保留原有取值范围；GPT Image 2 写入可选的 `modelV2` 字段，旧读取方可以忽略它。`SESSION_FORMAT_VERSION` 保持不变。

## 替代方案

**将 GPT Image 2 设为默认模型。** 否决——恢复可选路由不改变当前的 GPT Image 2.5 默认值。

**恢复之前移除的所有模型。** 否决——本次恢复只需要 GPT Image 2 及其现有 4K 选项。

## 后果

仍保存在存储中的版本 3 GPT Image 2 历史行会通过恢复后的目录校验。已由 `invalidRecords: 'backup-and-skip'` 移出的历史行不会自动恢复。部署策略未允许 GPT Image 2 或 4K 的账号仍只会看到获准选项。
