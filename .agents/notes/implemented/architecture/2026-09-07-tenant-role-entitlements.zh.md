# Agent Note: 租户角色权益

Status: implemented

[English](2026-09-07-tenant-role-entitlements.md) | 中文

## 问题

局域网网关给每个登录用户开一个独立的 `dsh web` 后端，各自持有独立的 `DSH_HOME`，但每一个后端拿到的组装完全相同：`harness.patches` 是一份全局列表，supervisor 对每个租户以同样方式展开。因此部署方无法表达"某人是管理员而另一人不是"，也无法对普通租户关掉生图这类昂贵能力。

写入边界上有一个对应的口子。租户会话在 `workspace-write` 下运行，租户 overlay 也已经把权限预设表收敛到只剩 `read-only` 与 `workspace-write`，因此常驻模式无法从 UI 抬高。可是一次性提权根本不查那张表：提权目标词汇是一个恒含 `danger-full-access` 的模块级常量，三个强制执行工具无条件把它写进自己的 schema，浏览器用户在审批框上点一次同意，就把一条完全不受限的命令交了出去。租户可以要到产品里最宽的模式，并且真的能拿到。

## 决策

权益是按租户选择的组装层，提权上限是部署配置值。

### 按角色叠加 patch

`gateway/users.yaml` 的行携带可选的 `role`，按与登录名相同的窄字符集校验，因为角色同时也是配置键。`gateway.config.yaml` 新增 `harness.rolePatches`（角色名到 overlay 路径的映射）与 `harness.defaultRole`（供未声明角色的行使用）。租户后端启动时，`Supervisor` 读取用户表，把该用户的角色解析成 overlay 列表，并把这些 `--patch` 参数追加在共享参数**之后**。顺序就是全部机制：`--patch` 按行 id 叠加、后写者胜出，因此排在 `gateway/tenant.cordis.patch.yml` 之后的角色 overlay 才能覆盖该文件设定的行。

用户表在每次后端启动时重读而非缓存，因此运维改完 `users.yaml` 只需重启那一个租户的后端，而不必重启整个网关。角色在 `rolePatches` 里没有条目，对该租户就是一次硬启动失败，写进它自己的 `gateway-backend.log` 并抛给调用方：静默退回到另一个角色的 overlay，会把一次配置笔误变成一次权限事故。完全不配置 `rolePatches` 的部署保持此前所有人共用一份组装的行为。

### 提权上限

`SandboxPolicyService` 新增 `maxEscalation` 配置字段，默认 `danger-full-access`，并暴露 `escalationTargets`：共享的 `ESCALATION_TARGETS` 阶梯在该上限处截断的结果。默认值恰是此前的行为，因此 headless、SDK、CLI 以及其他所有既有组合完全不变。选上限而非任意目标集合，是因为阶梯本身有序；"允许 `danger-full-access` 却禁止 `workspace-write`"不是任何人需要的策略。

`EscalationRequest` 新增 `allowedTargets`，`approveEscalation` 拒绝其外的目标。它在序列中的位置是承重的：放在严格更宽检查之后，非加宽请求才保留自己的错误文本；放在批准通道解析之前，部署方禁止的目标才绝不会打扰人类。一个谁都不该批准的审批框，只不过是批准它的一条途径。

`tool-bash`、`tool-pwsh` 与 `tool-fs` 现在改读 `sandboxPolicy.escalationTargets` 而非模块常量，`sandbox_permissions` 枚举与向下传递的 `allowedTargets` 都用它，因此广告出去的词汇与执行时检查不会互相矛盾。三者在后端受限时本来就要求 `ctx.sandboxPolicy`，因此没有任何组合新增依赖。`renderPolicyContext` 保持不动：模型上下文描述的是调用运行所处的模式，而不是其上方的阶梯。

有一条行为是有意保持不变的。当截断后的目标里没有比该次调用生效模式更宽的项时——上限 `workspace-write` 而会话就在 `workspace-write`——该字段仍会被广告，请求由严格更宽检查拒掉。这与今天 `danger-full-access` 会话的表现完全一致。

### 每个角色实际发什么

每个网关后端都会收到的租户 overlay 设置 `maxEscalation: workspace-write`，因此收紧是共享默认，只有 `admin` 需要重写那一行。`gateway/roles/admin.cordis.patch.yml` 把上限抬回 `danger-full-access`，并把常驻的 `danger-full-access` 预设放回选择器。`gateway/roles/member.cordis.patch.yml` 禁用 `tool-generate-image`、`image2-mode` 与 `ui-image2`。

功能开关必须是 patch 而不是 agent preset，因为产品部署把这些面向模型的媒体工具插在宿主工具注册表上（经由 Baoluo 共享租户 patch / [`media-tools` overlay](../../../../examples/web-cordis/media-tools.cordis.yml)），而不在 preset realm 里，因此该部署上无论会话挂载哪个 preset，其 agent 都看得见它们。两个角色文件都把所触及 `config` 的每个键写全，因为 patch 是整行替换目标行的 `config`，不是深合并。

本决策局部特化了[局域网托管工作区](../feature/2026-09-01-lan-managed-workspaces.zh.md)——后者确立了一租户一后端的网关——并扩展了[子进程沙箱决策](../../archived/feature/2026-07-06-sandbox.md)与[跨家族文件沙箱决策](../../archived/feature/2026-07-14-cross-family-fs-sandbox.md)中的提权编排。三者在各自覆盖的其余范围内均仍现行。

## 明确不做的事

**不做路径黑名单。** `tool-dewu-bridge` 与 `tool-dewu-sourcing` 的 `bridgeRoot` 指向租户树之外的目录，一刀切 deny 会直接打断这些租户在跑的产品流水线。`workspace-write` 白名单本来就已经把那些目录排除在可写范围之外；缺的只是堵住提权这条路。

**不做选项级权益。** 限制单个生成选项而非整个能力，需要该图像模式尚不存在的配置面、其 Remote 中对应的校验，以及一份由浏览器渲染的可用选项清单。本阶段提供的是整能力开关。

**不改读侧。** 进程内围栏与 Windows ACL 那一级在设计上都对读放行，本决策不改变这一点。租户仍能读到彼此的文件，与网关一贯声明的注意事项完全一致。

## 曾考虑的替代方案

**把提权上限交给每个工具家族。** 逐工具的旋钮会让 `bash` 与文件系统工具对"可以提权到什么"给出不同答案，而这正是共享沙箱包要防止的漂移。策略归属位置已经拥有模式与工作区根目录，阶梯自然也归它。

**把上限表达成任意的允许目标集合。** 更有表达力，但严格更差：模式是有序的，任何有意义的配置都是一个前缀，而集合会招来读者必须逐一推敲的不自洽组合。

**只在工具 schema 里执行上限。** schema 校验只检查被广告的键，因此未广告的 `sandbox_permissions` 依然会到达 `execute`——组合守卫存在的原因正是如此。上限必须是执行时检查，schema 收窄只是与之配套，而非替代。

**在询问用户之后再拒绝被禁止的目标。** 位置上更好放，却在训练人们对一个答案无关紧要的提示框一路点过去。更糟的是，为部署方禁止的动作弹出的审批 UI，对点击的人而言与真正授予的那一个毫无区别。

**让未知角色退回默认角色。** `rolePatches` 缺条目远更可能是角色名拼错而非有意省略，而猜测的失败模式是有人静默拿到了没人授予他的权益。让后端启动失败，可以把这个错误暴露得又响又局部。

**把角色放在网关会话 cookie 上而不是重读 `users.yaml`。** cookie 本来就标识用户，加上角色可以省掉每次后端启动的一次文件读取。代价是把每个人的权益冻结到下次登出为止，而这对一张运维手工编辑的表来说方向是反的；那次读取不过是每个进程启动读一个小 YAML 文件。

**用 agent preset 关掉生图。** preset 选择的是"某一个 agent 贡献什么"，而这些行属于宿主平面，任何 preset 都摘不掉它们。patch 是唯一够得着它们的层。

**把收紧写在各角色文件而不是共享租户 overlay 里。** 那样每个角色都得重写 `sandbox-policy` 行，于是安全值取决于每次新增角色时有没有记得写。放进共享 overlay，让收紧成为默认、抬高成为显式动作。

## 后果

部署方现在无需分叉组装就能区分租户：patch 够得着的任何行都可以按角色选择，随包发布的两个角色是示例而非封闭集合。member 的 agent 无法通过产品提供的任何路径拿到 `danger-full-access`——预设选择器不列出它，提权路径不弹框就拒绝——而管理员的既有行为完全不变。

代价是多了一条需要推理的组装轴。同一行现在可能对一个租户关、对另一个租户开，于是"这个部署跑的是什么"离开"对谁而言"就无法回答；重写了某个 `config` 的角色文件，也必须与它所覆盖的共享 overlay 保持同步。角色名现在是横跨两个文件的承重配置，拼错会让某一个租户的后端停摆，而不是降级运行。

这些都不改变账户边界。每个后端仍以同一个 Windows 账户运行，读仍然放行，传输仍是明文 HTTP。角色权益管的是产品给租户提供什么，而不是操作系统允许其 agent 做什么。

## 测试

`packages/sandbox/sandbox/tests/escalation.spec.ts` 钉住上限拒绝的逐字文本、它绝不到达审批方，以及它在严格更宽检查之后判定。`packages/sandbox/sandbox-policy/tests/policy.spec.ts` 覆盖默认值（完整阶梯，因此既有组合不受影响）、截断行为，以及加载时对非法上限的拒绝。`gateway/tests/tenant-role-entitlements.spec.ts` 断言两个角色 overlay 与租户 overlay `maxEscalation` 的解析后行内容、用户表的角色列、`rolePatches` 配置读取，以及未定义角色抛错而非解析成另一个角色的 overlay。
