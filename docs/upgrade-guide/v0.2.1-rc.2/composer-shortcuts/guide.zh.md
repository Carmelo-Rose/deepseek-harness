---
kind: upgrade-guide
description: "Composer 工具 chip 从始终显示的闲置行改为固定快捷入口和「更多」菜单。"
---
# Composer 工具改用固定快捷入口和「更多」菜单

[English](guide.md) | 中文

## 变更

以前，所有已注册的 `conversation.input.left` 工具 chip 都会显示在闲置 composer 行中。现在 Web composer 只在一行快捷入口中显示 `pinnedToolIds`，其他工具可从**更多**菜单打开。已聚焦但未固定的工具会保持显示，直到退出该模式。Host 侧 Conversation 设置可在**设置 → 快捷入口**中管理；Web 组合提供初始固定项。自定义 Web profile 作者和第三方 chip 作者会受到影响。`conversation.input.left` 现在提供 `registerActivation`；**更多**菜单通过它调用与闲置 chip 相同的同步激活手势。此偏好不存储在 Session 数据中。

## 迁移

1. 在 `cordis.yml` 中每个提供 `ui-conversation` 配置的 Web profile 或 overlay 里，把希望显示在闲置行中的工具 ID 写入 `pinnedToolIds`。替换组合配置时请写出完整目标列表。设置 `pinnedToolIds: []` 可清空闲置固定项；当前已聚焦的工具仍会显示到退出模式为止。否则保留 Web 组合默认值：`image2`、`image-to-prompt` 和 `video-to-prompt`。
2. 在每个第三方 `conversation.input.left` 组件中，注册与闲置 chip 使用的同一个同步激活回调，并由组件 effect 释放注册：

   ```tsx
   useEffect(() => registerActivation(activate), [registerActivation, activate])
   ```

3. 运行 Web profile，确认所选固定项显示在行中、其余工具显示在**更多**菜单中。从**更多**激活自定义 chip，并确认其行为与闲置 chip 相同。在**设置 → 快捷入口**中更改固定项后重新加载，确认已保存的选择仍在。无需迁移 Session 数据。
