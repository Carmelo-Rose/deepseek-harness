---
kind: upgrade-guide
description: "新 Web 会话默认使用完全权限，Web 执行权限选择器不再显示。"
---

# Web 会话默认使用完全权限

[English](guide.md) | 中文

## 变更

Web 之前继承执行默认值并显示权限选择器。Web 组合现在将 `permission.config.defaultPreset` 设为 `danger-full-access`，并禁用 `ui-permission`。新会话使用完全权限和 `approval: never`；输入框、`/permission` 弹窗和常规设置不再提供执行权限选择器。完全权限允许在 Host 账号的操作系统权限范围内访问工作区外文件。

已有会话保留记录的权限。手动 `/permission` 命令、角色与工具授权、额度、Desktop 和其他表层保持原有行为。

## 迁移

1. 无需迁移会话。重启更新后的 Host 后，刷新已打开的 Web 页面，以接收当前插件清单。

2. 检查后续针对 `permission` 或 `ui-permission` 的 profile 或部署补丁：它们可以覆盖发行版行为，且 `config` 补丁会替换整个对象。确认新创建的会话记录 `danger-full-access`，且三个选择器均不显示。外部网关的有效补丁和操作系统权限需由部署负责人核实。
