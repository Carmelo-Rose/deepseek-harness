---
description: "受管 Workspace 服务约定：部署方无需接受任意路径即可新建、采用、分配 scratch 并退役租户目录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-managed-workspaces

[English](README.md) | 中文

## 概述

`dsh-managed-workspaces` 让部署方通过 `ctx.managedWorkspaces` 拥有完整的 Workspace 文件系统生命周期。消费方可以列出不透明采用候选、新建命名目录、分配持久 Session scratch 存储并退役 Workspace，而不接受调用方提交的路径。请选择 [`managed-workspaces-local`](../managed-workspaces-local/README.zh.md) 等具体 Provider；本包只定义共享操作与错误，不直接访问文件系统。 不发布运行时不变式伴生入口；各 provider 拥有文件系统与 registry 关系。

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

实现或消费受管 Workspace Provider 时依赖本包；组合应挂载一个 Provider，而不是直接挂载该抽象服务。

### 何时使用

当 Host 而非浏览器负责授权目录落点时选择此服务。受信任的本机单用户组合继续使用普通 `WorkspaceRegistry.create(path)` 路径。

### 最小配置

本服务不声明配置。组合应挂载一个 Provider：

```yaml
- name: '@deepseek-ai/dsh-managed-workspaces-local'
  config:
    workspacesRoot: /srv/tenant/workspaces
    scratchRoot: /srv/tenant/scratch
    retiredRoot: /srv/tenant/retired-workspaces
```

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

`ManagedWorkspaces` 是 Service Definition。`types.ts` 拥有品牌化候选标识与操作结果；Provider 拥有路径授权、分配与退役。API controller 只消费该服务，不检查 Provider 根目录。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [本地 Provider](../managed-workspaces-local/README.zh.md)——文件系统规则与 journal 恢复。
- [Workspace 子系统](../../../docs/subsystems/workspace.zh.md)——注册表与受管模式行为。
- [LAN 运维](../../../docs/lan-managed-workspaces.zh.md)——租户布局与管理员恢复。

-----

<a id="model-experience"></a>
## 模型体验

### 受管 Workspace 服务

#### 模型看到什么

没有。本服务仅位于 Host，不增加工具、提示词文本、请求字段或 Session event。

#### Token effect

每次请求的直接 token 为零。

#### KV Cache 影响

没有；本服务绝不改变模型请求前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **本服务不提供隔离**——Provider 控制受支持的 Workspace 操作，但不限制其他文件系统能力。
- **每个 context 只有一个 Provider**——Cordis 服务所有权会拒绝同一 context 中的第二个实现。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
