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
  config/   gateway.config.yaml, users.yaml, .secret, .luopan-internal-token
  state/    console-state.yaml, console-settings.yaml, audit.jsonl, login-links.json (set admin.overlayDir to state/roles-generated)
  tenants/  default tenant root when tenants.root is not set
  tmp/<user>/  TEMP, TMP and TMPDIR of that tenant's backend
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

## 登录

用户可以用密码（`adduser`）登录，也可以用一次性登录链接登录。`users.yaml` 中仅用链接登录的行包含 `name`（稳定的租户目录名与 Cookie 主体）、可选的 `displayName`（显示在网关页面上），不含 `password`。在管理台的「导入名单」中粘贴 `登录名 姓名 [角色]` 的多行名单即可批量新增（Tab、逗号或空格分隔，可直接从 Excel 粘贴）；有问题或重复的行会单独报告并跳过，不影响其余行，导入本身不签发链接。之后管理员勾选一人或多人，一步生成他们的链接；管理台会复制好可直接发送的消息，由管理员粘贴到企微。本人在自己的电脑上打开链接后会看到确认页，确认后即登录，有效期为 `session.maxAgeHours`（最多 8760，即一年）。链接由确认页的 POST 消费，而不是由 GET 消费，因此聊天应用为生成预览而预取 URL 不会让链接失效。链接只能用一次，在 `session.loginLinkHours`（默认 72）后过期；为同一人再次签发会作废上一条。未使用的令牌只以 SHA-256 摘要形式保存在 `state/login-links.json`。每次签发都会记入变更记录。

网关登录会话从签发时起有固定有效期。调大 `session.maxAgeHours` 后，浏览器只要仍持有未过期的短期 Cookie，就会在下一次已认证的 HTTP 请求中收到新 Cookie；已过期的 Cookie 无法续签。重启网关时保持签名密钥和浏览器访问地址不变，登录状态就能保留。

在命令行中，`link` 会在该用户不存在时新增，并打印一条链接；在只用链接登录的部署上，第一个管理员就是这样进入的：

```
node --import tsx/esm gateway/src/bin.ts link <name> --display <display name> --role admin [--host <host:port>]
```

`--host` 默认取本机第一个 `192.168.*` 地址加监听端口。

设置租户模板后（`tenants.template`，或管理台「系统设置」页中覆盖它的值），家目录尚不存在的租户会在其后端首次启动时得到该目录的一份副本。副本先在家目录旁暂存，再改名就位；复制失败不会留下任何残留。模板顶层的 `workspaces`、`scratch`、`retired-workspaces`、`sessions` 与 `gateway-backend.log` 会被跳过；复制出的 `.credentials.yaml` 会删除 `records`，因为其中保存浏览器会话签名密钥等每个后端各自的密钥；共享的 `ARK_API_KEY` 等 `refs` 保留。已存在的家目录永不重新初始化。

## 管理台

持有 `admin.roles`（默认为 `admin`）中所列角色的人可以打开 `/__gw/admin`，在这里管理人员、角色、权益、后端状态与后端日志，无需在服务机上编辑文件。其他所有人访问该路径（包括其下的 API）都会得到 404，因此从租户会话里无法发现管理台的存在。管理员身份在每个请求上从 `users.yaml` 重新读取，而不是随登录 Cookie 携带，因此提权或降权在下一个请求即生效。

权益修改写入的是每个角色的生成 overlay `<admin.overlayDir>/<role>.cordis.patch.yml`，在 `gateway/roles/` 下的手写 overlay 之后应用。管理台永不编辑手写文件——那些文件的注释记录着每一行为什么要收紧它所收紧的东西。`admin.overlayDir` 默认为空，此时管理台是只读的；设置它即表示该部署主动开启写权限。允许的取值以复选框形式从 `docs/entitlement-catalog.json` 提供，超出该目录的取值会被拒绝，因为一个拼错的模型名会把那条轴收紧到空集，而不是显式失败。该目录缺失时，管理台保持只读并明确提示。

业务功能也在同一个生成 overlay 里按角色开关。`gateway/features.yaml` 把每个功能对应的 Loader 行归为一组——输入框左侧的 chip、它的宿主工具，以及只有它使用的宿主内核——「角色与权限」矩阵为某角色不能用的功能的每一行写入 `disabled: true`，于是 chip 消失，agent 也拿不到这个工具。开和关两种状态都会写出，因此从禁用某功能的角色复制出来的新角色可以重新打开它。该文件若列出租户组装（`packages/bundle/base`、`packages/bundle/web-app` 与 `harness.patches`）中不存在的行，网关拒绝启动，因为 Loader 遇到未知行只会警告并跳过，功能会保持开启；网关启动时还会按管理台状态重写全部生成 overlay，让功能新增的行覆盖到之前已保存的角色。

「系统设置」页管理租户模板目录，「罗盘报告」页管理每条罗盘线路的收件人。两项都保存在 `state/console-settings.yaml`，叠加在永不改写的 `gateway.config.yaml` 之上。网关没有 `luopan.tokenFile` 时不显示「罗盘报告」。线路本身、其 scope 前缀与共享令牌仍留在配置文件中，因为它们是与采集端的约定。收件人从 `users.yaml` 中按姓名或登录名选择，并指定其 `workspaces` 目录下的一个文件夹名。保存后的值从下一次后端启动或下一次投递起生效，无需重启网关；正在运行的收件人后端，其报告 scope 前缀在重启后刷新。每一项都可以恢复为配置文件中的值。没有账号的收件人会被跳过；一条线路没有任何人能接收某批报告时直接丢弃：网关以占位 ID 和 `skipped: true` 回复采集端，因为采集端会重放所有未以此方式回复的批次。

有两条限制既显示在页面上，也在此重申。保存对已经登录的人不会立即生效：租户的组装只在该后端启动时发生一次。每个后端会记录其启动时所用 overlay 与环境变量的指纹，管理台将其与现在启动会用到的指纹比较，于是页面顶部横幅会准确列出角色、功能、权益或罗盘范围已变更的在线租户，并可一键重启。重置密码不会结束该用户已有的会话，因为网关没有服务端会话存储；轮换 `gateway/.secret` 并重启网关是唯一的批量失效手段。

管理台会拒绝任何导致无人持有管理员角色的改动，拒绝管理员卸下自己的角色，也拒绝删除仍被 `admin.roles` 指名、仍是 `harness.defaultRole`、或仍有人持有的角色。这里没有重新进入的引导路径，因此第一个管理员——以及将来万一需要的恢复路径——从命令行创建：

```
node --import tsx/esm gateway/src/bin.ts adduser <name> --role admin
```

Gateway 组合变更需要重启 Gateway 进程后生效。关闭时会停止所有租户后端并中断正在运行的 Agent 请求；各后端下次启动时仍可读取 Session 日志。

## 安全限制

管理台治理的是产品给租户提供什么。它不是隔离机制，也不改变下面的任何一条。

受管 API 能阻止浏览器提交其他租户的绝对路径。它们不是操作系统安全边界：租户后端与 Agent 仍在同一个 Windows 账号下运行，因此其他路径发现与文件访问能力拥有该账号的权限。需要租户相互隔离时，应使用独立账号、受限 ACL、容器或 VM。

除非运维人员在前方配置 TLS 终止，否则 LAN 网关使用明文 HTTP。没有 TLS 时，密码、Cookie、提示词与响应都可被网络读取。在同时提供传输保护和操作系统级隔离之前，不得把该部署描述为安全多租户。
