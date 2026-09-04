---
description: "本地受管 Workspace Provider：配置租户根目录、审查路径限制并恢复带 journal 的 Workspace 退役操作。"
kind: "package-reference"
---

# @deepseek-ai/dsh-managed-workspaces-local

[English](README.md) | 中文

## 概述

`dsh-managed-workspaces-local` 在一个文件系统根目录下新建并采用租户 Workspace，为每个未分组 Session 提供持久 scratch 存储，并把删除的 Workspace 移入管理员保留区。它拒绝符号链接、嵌套或越界 Workspace、伪造候选、明确的名称冲突，以及配置根目录之外的启动记录。部署方拥有本地文件系统树时选择它；它能改善应用层资源归属，但不能隔离共享同一 OS 账号的进程。 不发布运行时不变式伴生入口；provider 在启动时和每次公开操作中校验文件系统关系。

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

在 Workspace 注册表之后挂载本 Provider，并提供三个由部署方拥有的绝对根目录。

### 何时使用

当一个 Host 账号拥有租户目录树且调用方不得提交任意路径时选择它。租户需要安全隔离时，应使用更强的操作系统账号、ACL、容器或 VM 隔离。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-managed-workspaces-local'
  config:
    workspacesRoot: D:/dsh-tenants/alice/workspaces
    scratchRoot: D:/dsh-tenants/alice/scratch
    retiredRoot: D:/dsh-tenants/alice/retired-workspaces
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `workspacesRoot` | 必填 | 其真实一级子目录可以注册为 Workspace 的根目录 |
| `scratchRoot` | 必填 | 稳定的每 Session scratch 目录根位置 |
| `retiredRoot` | 必填 | 退役 manifest 与保留目录的根位置 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-managed-workspaces-local)是所有可接受字段的完整来源。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

初始化会创建并规范化根目录、验证目录互不重叠且退役位于同一文件系统、续作 pending manifest，并审计注册表路径。候选 id 对规范一级子路径进行哈希。非空显示名称无法生成 slug 时，使用确定性的 ASCII 摘要片段，同时其 Workspace 标题保留该显示名称。退役先使用原子 JSON manifest 和同文件系统重命名，再变更注册表；恢复逻辑能识别重命名任一侧的状态。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [受管服务](../managed-workspaces/README.zh.md)——Provider 操作与共享错误。
- [Workspace 子系统](../../../docs/subsystems/workspace.zh.md)——注册表语义。
- [LAN 运维](../../../docs/lan-managed-workspaces.zh.md)——恢复过程与安全限制。

-----

<a id="model-experience"></a>
## 模型体验

### 本地受管存储

#### 模型看到什么

没有。路径会影响 Session 的执行 cwd，但本包不增加模型可见内容。

#### Token effect

每次请求的直接 token 为零。

#### KV Cache 影响

没有；存储操作不改变模型请求前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **没有 OS 隔离**——每个 Agent 都保留 Host 账号的文件系统权限。
- **没有自动清理或用户恢复**——管理员负责 scratch 与保留存储的生命周期。
- **退役要求同一文件系统**——活动根与保留根必须支持原子重命名。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
