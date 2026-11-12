# 局域网托管工作区

[English](lan-managed-workspaces.md) | 中文

## 概要

本参考介绍独立 Baoluo 部署使用的 DSH 组件。Baoluo Gateway 验证业务用户，并从固定安装产物为每个租户启动一个仅绑定回环地址的 `dsh web` profile。独立 Console 验证管理员，并通过网关的回环管理 API 运维 Gateway。网关部署代码和配置归 `baoluo-gateway` 项目维护。

## 目录

- [租户组合](#tenant-composition)
- [DSH 组件](#dsh-components)
- [账号与管理路由](#account-and-administration-routes)
- [部署限制](#deployment-limits)

<a id="tenant-composition"></a>
## 租户组合

租户的 web profile 包含 base、web 和 `baoluo-deployment-bundle`，后者通过固定依赖让部署业务插件进入正式 profile 解析器。Gateway 按顺序通过 patch 文件应用共享业务组合、角色 overlay、生成权限和管理员策略。部署 bundle 和 overlay 归 Baoluo 维护；DSH 源码 checkout 不作为运行依赖。

托管工作区 provider 在每个租户的 DSH home 下使用独立的 `workspaces`、`scratch` 和 `retired-workspaces` 根目录。浏览器请求创建或接纳工作区，不选择服务机上的任意路径。已有 home、Session、凭据和用户 profile 层保留在部署数据目录中。

<a id="dsh-components"></a>
## DSH 组件

- [managed-workspaces-local](../packages/workspace/managed-workspaces-local/README.zh.md) 负责租户目录创建、接纳、scratch 目录和保留式删除。
- [ui-workspace-managed](../packages/client/ui-workspace-managed/README.zh.md) 提供托管工作区操作界面。
- [ui-gateway-account](../packages/client/ui-gateway-account/README.zh.md) 显示网关身份和账号菜单。
- [entitlement-policy](../packages/interaction/entitlement-policy/README.zh.md) 应用角色配置的选项和每日限额。

<a id="account-and-administration-routes"></a>
## 账号与管理路由

账号 Client 读取 `GET /__gw/whoami`，响应为 `{ name, displayName, role, console }`，其中业务 `role` 由服务端解析，并通过 `POST /__gw/logout` 退出登录。其管理入口在新标签页打开 `/__gw/admin`；独立 Gateway 将该入口重定向到 Console。业务管理员角色不会创建 Console 管理员或管理会话。

Gateway 独占业务用户、登录链接、生成角色 overlay、设置和业务管理审计。Console 在本地 SQLite 中独占管理员账号、可撤销会话和运维历史。其服务端为发往 `127.0.0.1:9091/internal/admin/v1` 的请求签名；浏览器不能获得服务凭据。Gateway 管理租户进程，ConsoleAgent 管理 Gateway 服务。

<a id="deployment-limits"></a>
## 部署限制

Windows 部署仍在同一个 Windows 账号下使用独立租户进程和目录，这种安排不提供操作系统账号隔离。独立 Baoluo 项目负责传输配置、部署流程、不可变发布产物、备份和回滚；DSH 提供已安装的 CLI、profile 和插件。
