---
description: "Web 受管 Workspace 添加对话框：新建空白 Workspace、采用已授权候选，或继续使用 Session scratch 存储。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-workspace-managed

[English](README.md) | 中文

## 概述

`dsh-client-ui-workspace-managed` 用三项由部署方授权的操作替代目录选择：按名称新建空白 Workspace、采用 Host 提供的一级候选，或不使用 Workspace 而继续进入 Session scratch 存储。它填充 `ui-workspace` 拥有的两个 add-flow slot，并提供说明管理员保留的受管删除文案。应与受管 Host Provider 一起选择；本机单用户 Web 组合继续使用原生或浏览目录选择器包。 不发布运行时不变式伴生入口；槽位归属和 Remote 结果由各自的所属包校验。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在与 Workspace Remote 和受管 Host Provider 相同的 Web 组合中挂载此 Client 插件。

### 何时使用

浏览器用户不得查看或提交 Host 文件系统路径时选择它。不要同时向同一个 add-flow 单占 slot 挂载目录选择器 Client 包。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-client-ui-workspace-managed'
```

本包不声明配置字段。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

Client 入口在会话与侧边栏 Workspace add-flow slot 中注册同一个本地化组件。已注册 Workspace outcome 会绕过路径采用；scratch outcome 会调用无作用域 Session 新建。表单使用共享 Input 控件，接管目录为空时会说明：此处新建的 Workspace 已经注册、不会作为候选。一个小型展示服务让基础 Workspace 浏览器只在本包挂载时使用保留区专属删除文案。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-workspace](../ui-workspace/README.zh.md)——add-flow owner 与 Session 导航。
- [受管 Workspace 服务](../../workspace/managed-workspaces/README.zh.md)——共享 Host 操作。
- [LAN 运维](../../../docs/lan-managed-workspaces.zh.md)——部署行为与限制。

-----

<a id="model-experience"></a>
## 模型体验

### 受管 Workspace 对话框

#### 模型看到什么

没有。本包改变浏览器交互和 Session cwd 选择，而不是模型输入。

#### Token effect

每次请求的直接 token 为零。

#### KV Cache 影响

没有；UI 组合不改变请求前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **没有路径浏览器或 Git clone**——用户只能新建空目录或采用既有一级候选。
- **没有用户恢复**——删除文案会把恢复与清理交给管理员。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
