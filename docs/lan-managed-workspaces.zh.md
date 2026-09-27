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

### 部署数据根目录

设置 `DSH_GATEWAY_DATA=<data>` 后，部署自有的全部文件都移出源码树：

```text
<data>/
  config/   gateway.config.yaml、users.yaml、.secret、.luopan-internal-token
  state/    console-state.yaml、audit.jsonl（admin.overlayDir 设为 state/roles-generated）
  tenants/  未设置 tenants.root 时的默认租户根目录
  tmp/<user>/  该租户后端的 TEMP、TMP 与 TMPDIR
```

未设置该变量时，网关从 `gateway/` 读取 `gateway.config.yaml`、`users.yaml`、`.secret`、`console-state.yaml` 与 `audit.jsonl`，也不改动继承的 TEMP。执行 `gateway/src/bin.ts adduser` 时同样必须设置该变量，否则命令会写入源码树中的 `users.yaml`。迁移已有租户根目录时，需要在网关停止期间改写每个租户 `storages/` 下保存的 Workspace 绝对路径；启动审计会拒绝位于新根目录之外的记录。

受管 Provider 要求三个根目录互不重叠，并要求活动根与保留根位于同一文件系统。已注册 Workspace 的规范路径必须是 `workspaces` 下的真实一级子目录，否则会被拒绝。嵌套 Workspace、符号链接、根目录本身以及根目录之外的路径均无效。

## 浏览器行为

租户 overlay 禁用 `directory-picker-auto`，并挂载 `managed-workspaces-local` 与 `ui-workspace-managed`。**新建空白工作区**会把显示名称转换为 slug 并创建一个一级子目录；非空名称无法生成 slug 时，其目录使用确定性的 ASCII 摘要片段，同时 Workspace 保留该显示名称作为标题。**添加已有目录**只列出未注册的真实一级目录；通过此 UI 新建的 Workspace 会立即注册，因此不会再次作为候选出现。它把不透明候选 id 发回 Host。**不使用工作区**会创建 cwd 指向自身持久 scratch 目录的 Session。UI 不展示盘符、可编辑路径、服务机面包屑或操作系统文件夹对话框。

非管理员 Session 不显示 `/model` 命令或 composer 模型控件。新 Session 使用租户 profile 中 `agent-default-model` 设置的提供方与模型；当前部署的租户模板选择 `volcengine-agent-plan` / `doubao-seed-evolving`。管理员角色仍保留模型选择器。已有 Session 继续使用其日志中记录的模型路由。

## 删除与恢复

只要账本内任一 Session 存在运行中的 Agent，删除就以 `workspace-in-use` 失败；停止该 Agent 后重试。成功操作会写入 pending manifest，把目录重命名到管理员保留树，归档账本内的 Session，移除 Workspace 记录，再把 manifest 标记为 completed。

后端启动时，Provider 会读取每个 pending manifest。源目录仍存在时继续完成重命名；目标目录已存在时继续退役注册表记录；源和目标均不存在时，启动失败并等待管理员检查。目标冲突同样会失败。注册表退役前发生普通失败时，Provider 会尝试恢复源目录，但绝不会覆盖任一路径。

手工恢复时，先停止租户后端并检查 manifest，确认没有活动 Workspace 记录使用目标位置，再把 `<workspaceId>/workspace` 移回 manifest 记录的 `sourcePath`，最后决定是否通过 UI 重新创建 Workspace。不要通过编辑 pending manifest 来掩盖冲突。系统不提供自动过期或清理；管理员负责保留区与 scratch 存储的生命周期。

## 启动审计

每次后端启动都会审计 Workspace 注册表。越界记录会中止受管 Provider，并列出每个 Workspace id 与路径。后端停止期间修正记录或文件系统位置，然后重新启动。网关不迁移旧版租户目录布局。

## 管理台

持有 `admin.roles`（默认为 `admin`）中所列角色的人可以打开 `/__gw/admin`，在这里管理人员、角色、权益、后端状态与后端日志，无需在服务机上编辑文件。其他所有人访问该路径（包括其下的 API）都会得到 404，因此从租户会话里无法发现管理台的存在。管理员身份在每个请求上从 `users.yaml` 重新读取，而不是随登录 Cookie 携带，因此提权或降权在下一个请求即生效。

权益修改写入的是每个角色的生成 overlay `<admin.overlayDir>/<role>.cordis.patch.yml`，在 `gateway/roles/` 下的手写 overlay 之后应用。管理台永不编辑手写文件——那些文件的注释记录着每一行为什么要收紧它所收紧的东西。`admin.overlayDir` 默认为空，此时管理台是只读的；设置它即表示该部署主动开启写权限。允许的取值以复选框形式从 `docs/entitlement-catalog.json` 提供，超出该目录的取值会被拒绝，因为一个拼错的模型名会把那条轴收紧到空集，而不是显式失败。该目录缺失时，管理台保持只读并明确提示。

有两条限制既显示在页面上，也在此重申。保存对已经登录的人不会立即生效：租户的组装只在该后端启动时发生一次，因此管理台提供按租户重启，并指名谁需要重启。重置密码不会结束该用户已有的会话，因为网关没有服务端会话存储；轮换 `gateway/.secret` 并重启网关是唯一的批量失效手段。

管理台会拒绝任何导致无人持有管理员角色的改动，拒绝管理员卸下自己的角色，也拒绝删除仍被 `admin.roles` 指名、仍是 `harness.defaultRole`、或仍有人持有的角色。这里没有重新进入的引导路径，因此第一个管理员——以及将来万一需要的恢复路径——从命令行创建：

```
node --import tsx/esm gateway/src/bin.ts adduser <name> --role admin
```

Gateway 组合变更需要重启 Gateway 进程后生效。关闭时会停止所有租户后端并中断正在运行的 Agent 请求；各后端下次启动时仍可读取 Session 日志。

## 安全限制

管理台治理的是产品给租户提供什么。它不是隔离机制，也不改变下面的任何一条。

受管 API 能阻止浏览器提交其他租户的绝对路径。它们不是操作系统安全边界：租户后端与 Agent 仍在同一个 Windows 账号下运行，因此其他路径发现与文件访问能力拥有该账号的权限。需要租户相互隔离时，应使用独立账号、受限 ACL、容器或 VM。

除非运维人员在前方配置 TLS 终止，否则 LAN 网关使用明文 HTTP。没有 TLS 时，密码、Cookie、提示词与响应都可被网络读取。在同时提供传输保护和操作系统级隔离之前，不得把该部署描述为安全多租户。
