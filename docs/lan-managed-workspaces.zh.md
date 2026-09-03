# LAN 受管工作区

[English](lan-managed-workspaces.md) | 中文

本文供仓库中 Windows LAN 网关的运维人员查阅。网关为每个登录用户提供一棵受管目录树，并以该目录树启动一个绑定回环地址的 `dsh web` 后端。浏览器请求新建 Workspace、采用候选目录或 scratch Session；它绝不选择任意服务机路径。

## 目录布局

对于用户 `<user>`，`gateway/src/supervisor.ts` 在配置的租户根目录下创建以下目录，并把其绝对路径传给后端：

```text
<tenantRoot>/<user>/
  workspaces/                 registered Workspace directories
  scratch/<session-hash>/     persistent ungrouped Session directories
  retired-workspaces/
    .journal/<workspaceId>.json
    <workspaceId>/workspace/  administrator-retained deleted directory
```

受管 Provider 要求三个根目录互不重叠，并要求活动根与保留根位于同一文件系统。已注册 Workspace 的规范路径必须是 `workspaces` 下的真实一级子目录，否则会被拒绝。嵌套 Workspace、符号链接、根目录本身以及根目录之外的路径均无效。

## 浏览器行为

租户 overlay 禁用 `directory-picker-auto`，并挂载 `managed-workspaces-local` 与 `ui-workspace-managed`。**新建空白工作区**会把显示名称转换为 slug 并创建一个一级子目录；非空名称无法生成 slug 时，其目录使用确定性的 ASCII 摘要片段，同时 Workspace 保留该显示名称作为标题。**添加已有目录**只列出未注册的真实一级目录；通过此 UI 新建的 Workspace 会立即注册，因此不会再次作为候选出现。它把不透明候选 id 发回 Host。**不使用工作区**会创建 cwd 指向自身持久 scratch 目录的 Session。UI 不展示盘符、可编辑路径、服务机面包屑或操作系统文件夹对话框。

## 删除与恢复

只要账本内任一 Session 存在运行中的 Agent，删除就以 `workspace-in-use` 失败；停止该 Agent 后重试。成功操作会写入 pending manifest，把目录重命名到管理员保留树，归档账本内的 Session，移除 Workspace 记录，再把 manifest 标记为 completed。

后端启动时，Provider 会读取每个 pending manifest。源目录仍存在时继续完成重命名；目标目录已存在时继续退役注册表记录；源和目标均不存在时，启动失败并等待管理员检查。目标冲突同样会失败。注册表退役前发生普通失败时，Provider 会尝试恢复源目录，但绝不会覆盖任一路径。

手工恢复时，先停止租户后端并检查 manifest，确认没有活动 Workspace 记录使用目标位置，再把 `<workspaceId>/workspace` 移回 manifest 记录的 `sourcePath`，最后决定是否通过 UI 重新创建 Workspace。不要通过编辑 pending manifest 来掩盖冲突。系统不提供自动过期或清理；管理员负责保留区与 scratch 存储的生命周期。

## 启动审计

每次后端启动都会审计 Workspace 注册表。越界记录会中止受管 Provider，并列出每个 Workspace id 与路径。后端停止期间修正记录或文件系统位置，然后重新启动。网关不迁移旧版租户目录布局。

## 安全限制

受管 API 能阻止浏览器提交其他租户的绝对路径。它们不是操作系统安全边界：租户后端与 Agent 仍在同一个 Windows 账号下运行，因此其他路径发现与文件访问能力拥有该账号的权限。需要租户相互隔离时，应使用独立账号、受限 ACL、容器或 VM。

除非运维人员在前方配置 TLS 终止，否则 LAN 网关使用明文 HTTP。没有 TLS 时，密码、Cookie、提示词与响应都可被网络读取。在同时提供传输保护和操作系统级隔离之前，不得把该部署描述为安全多租户。
