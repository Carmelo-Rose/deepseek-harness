# Agent Note: 仅管理员可用的模型选择器

Status: implemented

[English](2026-09-27-administrator-only-model-picker.md) | 中文

## 问题

局域网网格里租户的界面集合是按角色选择的：`harness.rolePatches` 指明每个角色追加哪些 overlay，生图能力与提权上限在不同人之间的差异就是这样来的。模型选择器从来不在这份选择之内。它随出厂的 `web-app` 组装一起挂载，所以网关启动的每一个后端都会带上它，任何登录者都能改变应答自己会话的模型。`harness.admin.roles` 已经决定了谁能进入管理控制台，但这个判定对租户自身的组装毫无影响。

## 决定

模型选择是管理员的界面。`gateway/model-selection-policy.cordis.patch.yml` 只带一行 `{ id: ui-model-selection, disabled: !!js process.env.DSH_GATEWAY_ADMIN !== 'true' }`，supervisor 把它作为最后一个 `--patch` 追加进每次租户启动。`Supervisor.compositionOf` 用 `isAdminIn` 解析这个标记，也就是管理控制台做授权时用的同一个判定，因此一行的角色同时决定两面。

`Supervisor` 把启动参数与环境变量交给导出的 `tenantLaunch` 函数组装，`start` 用它 spawn。overlay 顺序在这里是承重的：`--patch` 按行 id 叠加、后写者胜出，所以这一行排在共享租户 overlay 之后、排在该角色手写 overlay 之后，也排在管理控制台为该角色生成的 overlay 之后。

独立运行的 `dsh web` 既拿不到这个 patch 也拿不到这个变量，因此保留选择器；这一对只存在于网关的按租户启动之内。

本记录扩展[租户角色权益](2026-09-07-tenant-role-entitlements.zh.md)（它确立了按角色叠加 overlay 的机制）与[网关管理控制台](../feature/2026-09-14-gateway-admin-console.zh.md)（它确立了 `harness.admin.roles`）。两者对其余内容仍然现行。

## 已考虑的替代方案

**在每个非管理员角色的 overlay 里禁用该行。** 每个角色文件都得重写这一行，新建的角色在别人想起来之前会一直带着选择器。控制台里创建的角色继承其基角色的 overlay，所以从 `admin` 复制出的角色会保留管理员的界面集合——正是上面的顺序所拒绝的那种情形。

**让模型选择包去问网关自己的用户是谁。** 那需要给 client 包新增一个公开面，还要为组装层早已决定的信息开第二条读取路径，而且它只卡住选择器：下一个仅管理员的行要各自再问一遍。`disabled` 表达式是 Loader 已有的词汇。

**通过 agent preset 来门控。** preset 选择某个 agent 贡献什么，但 `ui-model-selection` 是 host 平面的行，任何 preset 都移除不了它——这也是角色权益用 patch 而非 preset 的原因。

**让 `compositionOf` 自己判断 `adminRoles.includes(role ?? defaultRole)`。** 那会复制 `isAdminIn`，而后者的文档已经写明控制台不能与 supervisor 对同一人的角色有分歧。两次解析会在其中一次学会处理控制台创建的角色时开始漂移。

## 后果

不在 `harness.admin.roles` 里的租户使用其组装默认选定的模型，且无法更改，包括继承了管理员 overlay 的自定义角色。可见性现在只回答一个问题——这个角色是不是管理员——而不是某人恰好收到的那些层的并集，所以授予选择器是改 `admin.roles`，不是新增角色文件。

代价是两个文件之间的网关内部约定：`DSH_GATEWAY_ADMIN` 只被 `model-selection-policy.cordis.patch.yml` 读取，而该 overlay 只被 `tenantLaunch` 应用。改动其中任何一侧的名字，都会静默地放宽或收紧所有租户的界面集合，下面这些对 argv 与行内容的断言就是钉住它的证据。

以上都不改变账号边界：角色权益管理的是产品向租户提供什么，而不是操作系统允许其 agent 做什么。

## 测试

`gateway/tests/tenant-role-entitlements.spec.ts` 断言该策略 overlay 解析后的行内容、完整的租户 `dsh web` argv 且策略 patch 位于最后、以及子进程环境里发布的管理员标记与受管根目录。`verify-cordis-config` 校验这个新 overlay 文件，`gateway/tests/admin-authorization.spec.ts` 继续负责 `isAdminIn` 自身。
