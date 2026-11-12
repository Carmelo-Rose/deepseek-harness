# Agent Note: LAN 受管工作区

Status: implemented

[English](2026-09-01-lan-managed-workspaces.md) | 中文

## 问题

LAN 网关为每个租户运行一个绑定回环地址的 Web 后端。目录选择器的自动判定因此把 Host 视为本地环境并选择服务机的原生文件夹对话框，尽管浏览器用户位于远端。允许该浏览器提交绝对路径还会把展示错误变成租户授权错误：所有后端在同一个 Windows 账号下运行，伪造路径可以指向其他租户的文件。

网关需要一种表达浏览器意图的工作区生命周期，且不能把路径字符串当作租户权限。本阶段还必须明确区分应用层资源归属与操作系统级隔离。

## 决策

LAN 租户使用 `ctx.managedWorkspaces`，由 `@deepseek-ai/dsh-managed-workspaces-local` 提供。网关为每个 Provider 传入位于同一文件系统且互不重叠的三个绝对根目录：`workspaces`、`scratch` 和 `retired-workspaces`。Provider 在提供请求前创建并规范化这些根目录；既有 Workspace 记录若不是租户工作区根目录下的真实一级子目录，启动会失败。

浏览器可以根据显示名称创建目录、采用 Provider 签发的候选 id，或创建不属于 Workspace 的 Session。受管模式绝不提交绝对路径。新建名称通过 `@sindresorhus/slugify` 处理；空显示名称、Windows 保留名或既有目录都会明确失败，不自动追加后缀。非空显示名称无法生成 slug 时，使用确定性的 ASCII 摘要片段，同时其 Workspace 标题保持该显示名称不变。采用候选仅包含未注册的真实一级目录，候选 id 只有在 Provider 的最新列表仍包含它时才有效。

`session.create` 使用所选 Workspace 路径或稳定的 Session 专属 scratch 目录。受管模式拒绝显式 `cwd`。既有的不属于 Workspace 的 Session 保持可编辑；只有尚未存在 Session 的初始状态才打开 Workspace picker。普通 `workspace.create({ path })` 仍供本机组合使用，并在受管模式下拒绝。LAN overlay 禁用 `directory-picker-auto`，挂载受管 Host 与 Client 包，因此服务机不会为浏览器流程打开文件夹对话框。基础 Workspace UI 把 directory-picker Remote 视为可选能力；native 与 browse 流程在其存在时使用它，managed 流程则不依赖它而填充同一组添加流程 slot。

删除受管 Workspace 时，只要任一成员 Session 的 Agent 正在运行就会拒绝。随后操作写入 pending manifest，把目录重命名到 `retired-workspaces/<workspaceId>/workspace`，并调用 `WorkspaceRegistry.retire()` 归档账本内的 Session、移除记录。completed manifest 结束操作。启动会幂等续作 pending manifest；注册表提交前的普通失败会尝试把目录移回。保留的 manifest 是管理员恢复记录。受管模式不提供用户恢复或自动清理。

既有本机删除与原生选择器决策对普通单用户组合仍然有效。本决策只针对 LAN 受管组合，局部特化[删除 Workspace 注册记录](../../archived/feature/2026-07-27-workspace-registration-deletion.md)与[原生 Workspace 目录选择器](../../archived/feature/2026-07-27-native-workspace-directory-picker.md)。[租户角色权益](../architecture/2026-09-07-tenant-role-entitlements.zh.md)反过来局部特化了本决策：这里确立的网关给每个租户下发同一份组装，而该 Note 在其之上叠加按角色的 overlay。

## 安全限制

受管根目录与品牌化候选 id 能阻止受支持的 Host API 跨越租户目录。它们不能隔离共享同一 Windows 账号的 Agent。Agent 若通过其他机制发现路径，仍可读取该账号有权访问的文件。产品将此能力描述为受管租户，而不是安全多租户。

网关的明文 HTTP 传输也会让密码、Cookie 与提示词暴露给网络观察者。TLS 终止以及操作系统账号、ACL、容器或 VM 隔离仍属于独立部署工作。

## 备选方案

**保留自动原生或浏览目录选择。** 原生选择器会在错误的机器上打开，而文件系统浏览器会暴露服务机路径，并把任意路径提交纳入租户 API。

**使用一个远程 Windows 账号和 VS Code 风格的目录选择。** 该模型适用于受信任的单用户远程机器，但不能在共享同一进程账号的浏览器租户之间建立资源边界。

**名称冲突时追加随机后缀。** 静默追加后缀会掩盖用户实际创建的持久目录。明确的冲突错误保持名称确定，并让用户自行选择其他名称。

**立即删除文件或提供用户回收站。** 立即删除会让多步骤元数据操作无法恢复。用户可见回收站会引入本阶段不需要的授权与生命周期语义；管理员保留区加 journal 能保留可恢复性，又不会把它包装成产品恢复功能。

## 后果

LAN UI 获得新建、采用与 scratch 三条路径，不展示盘符、路径编辑或服务机面包屑。本机 Web 组合保留既有目录选择器与仅删除元数据的语义。

每个租户的 scratch 与保留区会持续占用存储，直到管理员清理。启动可能因越界旧记录失败，而不是继承它们。文件系统重命名要求工作区根与保留根位于同一文件系统。本能力提高资源归属的正确性，但不会降低共享 Windows 账号下 Agent 的权限。
