---
description: "在单台服务机上准备公共目录启动配置，并为指定的 DSH 租户启用统一存储。"
kind: "user-guide"
---

# 配置统一存储

[English](unified-storage.md) | 中文

## 摘要

为公共服务使用独立的 Harness 主目录。运行中的 SQLite 文件放在服务机本地持久磁盘上，仅数据源目录可以使用网络共享盘。现有部署在完成隔离及恢复演练前，保持网关接入关闭。

## 目录

- [准备服务](#prepare-the-service)
- [接入租户](#connect-tenants)
- [迁移数据集](#migrate-a-dataset)
- [恢复服务](#recover-service)

<a id="prepare-the-service"></a>

## 准备服务

安装包含[存储插件](../../packages/storage/unified-storage/README.zh.md)的配套 DSH 构建。把[启动配置目录](../../packages/storage/unified-storage/profile/)复制到 `$DSH_HOME/profiles/storage-public`。将 `DSH_UNIFIED_ROOT` 设为本机绝对路径，`DSH_UNIFIED_ENV` 设为环境名，默认值为 `production`。把 [policy.json](../../packages/storage/unified-storage/policy.example.json) 放到环境目录下。将示例 ID 替换为网关分配的不可复用标识 `sessionPrincipalId`，逐个列出租户的授权来源与私有目录。更新时递增版本号，原子替换策略文件。

准备至少 32 个字符的随机访问令牌，保存到仅网关和公共实例可读的文件，设置 `DSH_UNIFIED_TOKEN_FILE` 指向它。用操作系统权限限制管理数据库、各租户目录和已发布快照的直接访问。如果同一系统账号下的不可信租户进程能读取其他租户数据或网关密钥，禁止启用。

Windows 服务机可以使用受管理的 Linux 虚拟机或容器托管独立的本地 Redis 服务，仅向本机回环地址转发端口。为公共实例配置 ACL，允许访问 `dsh:*` 键、执行脚本以及使用[缓存代码](../../packages/storage/unified-storage/src/cache.ts)所需的字符串、哈希和有序集合操作。仅在公共实例设置 `DSH_UNIFIED_REDIS_USER` 和 `DSH_UNIFIED_REDIS_PASSWORD`。服务端内存上限要为应用额度以外的开销留出余量，关闭独立键淘汰以保留记账数据。首次隔离演练时可以让 Redis 离线。

```powershell
$env:DSH_HOME = 'D:\DSH\publisher'
$env:DSH_UNIFIED_ROOT = 'D:\DSH\storage'
$env:DSH_UNIFIED_ENV = 'staging'
$env:DSH_UNIFIED_TOKEN_FILE = 'D:\DSH\secrets\storage.token'
pnpm dsh --profile storage-public
```

含有 `原图` 的商品目录用 `products`，仅用于逐级浏览的目录用 `browse`，共享素材目录用 `media`。成品根目录单独登记在对应租户的 `privateRoots` 中，不能放在任何公共来源下。每个账号实例的目录分别保存素材、任务、旧版写入历史和衍生清单。仅使用磁盘演练时，可在公共实例设置 `DSH_UNIFIED_REDIS_DISABLED=1`。

共享模板需要在公共启动配置中安装配套商品套图插件，启动命令追加 `--patch apps/cli/config/examples/unified-storage-templates.patch.yml`。目录类型使用 `templates`，由商品模板校验器生成目录，不带审核选择及租户自定义名称。

<a id="connect-tenants"></a>

## 接入租户

在宝螺网关填写 `unifiedStorage.enabled`、`root`、`environment`、`tokenFile`、`url` 和 `tenantPatch`。默认地址为 `http://127.0.0.1:9487`，更改端口时同步设置公共实例的 `DSH_UNIFIED_PORT`。让网关加载[租户补丁](../../apps/cli/config/examples/unified-storage-tenant.patch.yml)。补丁替换标准 JSON Domain 配置。若部署使用其他路由，组合时要保留这些路由。

只有当前授权包含某个公共来源的租户才能读取它。已配置的私有目录继续沿用各自的浏览规则。用两个隔离账号测试相同本地 ID，缓存仍有效时撤回其中一个授权，确认下一次读取遭拒。所有通过宝螺管理端认证的管理员均可访问存储管理页面。租户令牌无法调用管理接口。

<a id="migrate-a-dataset"></a>

## 迁移数据集

保持原附件、成品和会话历史位置不变。在**存储管理 → 数据迁移**中选择一个租户和 `media` 或 `jobs`。启动复制，查看断点，核对最终记录。切换需要备份、核对通过和成功的回退演练。上线前使用隔离副本演练，仅在隔离环境的策略中将数据集加入测试账号的 `rehearsed` 清单来执行切换。确认回退保留切换后新增的写入，且不重复执行付费任务。记录结果后才可逐个放行对应的生产租户。生产部署需单独授权。

<a id="recover-service"></a>

## 恢复服务

数据源离线时保留最近一次通过核对的快照，恢复连接后再刷新。写入结果不明时停止受影响的写入方，保留数据库和日志，先查明已持久化的存储选择再重试。重新打开 JSON 单元可核对未确认的旧存储写入。禁止用旧备份直接覆盖运行中的数据库来切换。租户缓存清理只处理所选范围的 Redis 衍生记录及预览文件，保留权威文件和迁移历史。
