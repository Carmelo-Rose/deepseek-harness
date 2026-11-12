# Agent Note：局域网网关新增用于管理人、角色与权益的管理台

Status: implemented

[English](2026-09-14-gateway-admin-console.md) | 中文

## 问题

局域网网关早已具备给不同的人不同能力所需的一切，却没有任何操作它的方式。加一个人意味着通过 SSH 跑 `bin.ts adduser`。给这个人一个角色意味着用编辑器打开 `gateway/users.yaml`，手工补上一行 CLI 从来不写的字段。改一个角色能做什么，意味着手工编辑 `gateway/roles/<role>.cordis.patch.yml`。

最后这一条不只是繁琐，因为 `resolveRolePatches` 对无法识别的角色是硬失败——这是刻意的，为的是让一个拼写错误永远不会被读成「悄悄降级到别人的权益」。这个正确决定的代价是：一个敲错的角色名等于一个后端拒绝启动的租户，而且要等到那个人登不进来才会被发现。

权益的取值在下一层带着同样的风险。`verify-entitlement-keys` 能抓出无人声明的键，但没有任何东西会抓出超出某个键词表的**取值**：一份包含 `nano-banana-3` 的允许模型列表，收紧到的是消费方从未提供过的集合，于是这条轴悄悄地什么都不允许。两种失败的形状是一样的——文本编辑器接受任何字符串，而拒绝它的东西在三层之外、几小时之后。

## 决策

一个由网关进程自己持有的管理台，挂在 `/__gw/admin`，照登录页既有的做法用内联 HTML 渲染。

网关是正确的宿主，理由有三条彼此独立，其中只有一条是图省事。它是唯一位于所有租户信任域之外的进程：所有租户后端跑在同一个 Windows 账号下，所以挂进任何一个租户后端的管理 RPC，都会被那个租户自己的 agent 够到。它是唯一看得见、也停得掉其他进程的进程。而且放在这里的页面天然位于 `verify-client-ui-i18n`、`packages/*/*/src` 的逐文件覆盖率门禁、`platform.ts`/`seed.ts` 客户端注册表、`packages/bundle/web-app` 的两处挂载点以及 zh/en 词典之外——这些东西一个仅供运维使用的界面全都不需要，而若不放在这里则全都要满足。

### 管理台永不编辑手写 overlay

`gateway/roles/admin.cordis.patch.yml` 和它的 member 对应文件里满是注释，解释每一行为什么要收紧它所收紧的东西。js-yaml 往返一次会把这些注释全部吃掉，而且仓库里不会有任何东西察觉。

所以管理台改为写第四层：`<admin.overlayDir>/<role>.cordis.patch.yml`，在手写 overlay 之后应用。`--patch` 按行 id 合并、后写者胜出，因此生成文件覆盖手写文件，同时让后者逐字节保持原样。`resolveRolePatches` 在该文件存在时追加它，而真正重要的那条测试断言的是——写入之后手写文件没有变化，而不只是新文件出现了。

`admin.overlayDir` 默认为空，这让管理台是只读的。写权限需要一个部署主动开启，而不是随升级自动获得。

### 三层叠加需要来源标注，否则就是黑箱

生效的权益现在是：共享租户 overlay，然后手写角色 overlay，然后生成 overlay。一个看到某个值却说不出它由哪一层产生的运维，也就说不出该改哪个文件，所以 `resolveEntitlementSources` 会走一遍这个栈，逐键报告最后是哪一层设置了它；页面把这个结果渲染在每条轴旁边。

它同样会报告那些**什么都不配**的层。在出厂配置里，两个共享 overlay——`product-pipeline.cordis.yml` 和 `tenant.cordis.patch.yml`——根本不带 `entitlement-policy` 行，而一个悄悄省略它们的栈展示，会让运维去打开两个无法解释屏幕上任何内容的文件。

### 目录是合法取值的唯一权威

`scripts/gen-entitlement-catalog.ts` 不启动任何东西。键来自 `collectDeclaredEntitlementKeys`，也就是 `verify-entitlement-keys` 本来就持有的静态声明合并扫描。取值来自消费方传给 `declare()` 的词表常量，直接 import：`Image2ModeService` 注入四个服务，所以运行时采集等于为了读四个冻结数组而把整个 host 栈立起来。展示文案放在生成器里的一张表中，做法与 `gen-tool-catalog.ts` 自带其散文一致。

一个被声明却没有文案的键，或一个有文案却不再被声明的键，都会双向地让 `verify-entitlement-catalog` 失败，并指名该改哪个文件。管理台从 `docs/entitlement-catalog.json` 渲染复选框，并拒绝写入其外的取值。目录缺失时管理台降级为只读并明说——绝不降级成文本输入框，因为「让运维自己敲」正是这里唯一不能存在的选项。

### 功能开关关闭的是宿主行，而不只是可见 chip

`gateway/features.yaml` 是管理台可以按角色切换的业务能力目录。每个功能拥有自己的 Loader 行：输入框里的 composer chip、agent 可调用的宿主工具，以及只被该功能使用的内核行。生成的角色 overlay 为每一行写入 `disabled: true`，因为只在浏览器里隐藏 chip 会让宿主工具继续注册，agent 仍然可以调用。`loadFeatureCatalog` 拒绝重复归属的行，`assertFeaturesComposed` 在网关启动前把所有行与 base、web-app 和 harness patch 文件比对；未知行会被 Loader 跳过，功能就会保持开启。启动时会按保存的功能状态重写生成 overlay，包括显式的 `disabled: false`，因此目录新增的行会触达到已有角色，从某个角色复制出来的角色也可以重新授予功能。某个共享内核若被其他能力共同使用，就不放进功能列表。

### 没有人能把自己锁在门外

这里没有重新进入的引导路径。如果唯一持有管理员角色的人失去了它，`/__gw/admin` 对所有人都不可达，直到有人在服务机上编辑 `users.yaml`。

与其为每种改动写一条守卫，不如让每次改动都产出一张「改动后的用户表」，再由同一个函数裁决：管理员不得卸下自己的角色（提示语让他去找同事操作，这才是可行动的那一半），而且任何改动都不得让管理员人数归零。一种无法把自己表达成「改完之后的表」的改动根本到不了写入函数，所以将来的批量导入天然被覆盖。一个仍被 `admin.roles` 指名、仍是 `defaultRole`、或仍有人持有的角色不可删除。`adduser --role admin` 是恢复通道，而且它刻意不带管理员校验——它必须在一个管理员都不存在、因而无人能授权的情况下仍然可用。

管理员身份在**每个请求**上从 `users.yaml` 重新读取，而不是随 `dsh-gw` cookie 携带，因此一次提权在下一个请求生效，而不是在下一次登录生效。每个写函数自己调用 `assertAdmin`，而不只是分发到它的那条路由：将来新增的、忘了检查的路由依然写不进去。非管理员收到的是 404 而非 403——租户不应当得知这个管理台存在。

## 备选方案

**直接原地编辑手写角色 overlay。** 最显而易见的形态，也正是生成层存在的理由：那些文件承载着解释每一次收紧决定的注释，一次 YAML 往返会全部销毁，而仓库里没有任何门禁会抓到这个损失。将来任何把两层收敛回一层的「简化」，都会原样重新引入这个问题。

**把管理台挂进租户后端，做成 `apps/web` 的一个界面。** 这样能继承客户端技术栈、i18n 词典和既有的 Remote 管道。但这同时会把管理 RPC 放进一个每个租户自己的 agent 都够得到的进程里，因为所有后端共用一个 Windows 账号；而且它停不掉、也看不见其他后端，而这正是管理台一半的用途。

**引入 CASL，照 `workbench` 代码库的做法。** `gateway/package.json` 是 `dependencies: {}`，`login-page.ts` 开头就写着「无打包器、无资源、无构建步骤」。DSH 已经有了执行层——`entitlementPolicy.check/consume` 与 `sandbox-policy` 的 `maxEscalation`；在它旁边再放第二个判定引擎，等于同一个问题有两个答案。

**逐用户的权益覆盖。** 之前否决过，这次继续否决：授予挂在角色上，人通过角色获得。逐用户表会让生效值变成四层合并，而三层已经必须配一个来源展示才读得懂。

**通过启动消费方插件来采集目录**，照 `gen-tool-catalog.ts` 的做法。运行时注册确实是更好的真相来源，但 `Image2ModeService` 注入 `storageDomain`、`sessions`、`imageGeneration` 和 `attachments`，这等于为了读四个冻结数组而把整个 host 立起来。静态 import 加上与 `collectDeclaredEntitlementKeys` 的双向漂移校验，用零启动成本买到了同样的保证。

**只在浏览器里隐藏 composer chip。** 这样页面看起来受限，但宿主工具仍会注册给 agent。目录因此关闭完整的自有 Loader 行集合，并刻意排除会被其他功能共同使用的共享内核行。

**`dataScope: own | workspace` 与两级组织**，同样来自 `workbench`。DSH 的隔离是一租户一进程一个 `DSH_HOME`，没有共享数据面可供行级可见性附着；而登录名即租户目录名，也就没有第二级可建模。

## 影响

`gateway/src/bin.ts` 顶部的免责声明原封不动地成立。所有后端跑在同一个 Windows 账号下，沙箱限制的是写入而不是读取，流量是明文 HTTP。这个管理台治理的是产品给租户提供什么，不是操作系统允许他们的 agent 做什么——而且这句话写在页面的文案里，不只写在这份笔记里。

有两处缺口写在页面本身而不是留给文档，因为管理台会主动诱发这两种误解。保存仍不等于正在运行的后端立刻改变：组装只在租户后端启动时发生一次，每个后端会记录当时采用的参数和环境变量指纹。管理台把该指纹与现在重新启动会采用的输入比较，准确列出角色、功能、权益或罗盘范围发生变化的在线租户，并为它们提供一次性重启动作。以及，重置密码不会让任何人退出登录：网关没有服务端会话存储、也没有吊销机制，已签发的 cookie 在其有效期内一直有效，而轮换 `gateway/.secret` 是唯一存在的批量失效手段。补上第二个缺口意味着引入服务端会话表，那是一次比这次更大的改动。

`gateway/src/admin-entitlements.ts` import 了 `scripts/cordis-yaml.ts`，这是 `gateway/src/` 下第一次有东西伸到 `gateway/` 之外。它是解析共享租户 overlay 所携带的 `!!js` 标签所必需的，而普通 `yaml.load` 会直接拒绝；复制那个 54 行的解析器会重复一份仓库重复度门禁正在盯着的东西，而两份标签 schema 必然漂移。`dependencies: {}` 约束的是 npm 依赖，不是仓库内的相对 import。

`gateway/` 没有 `tsconfig.json`，也不在 `tsc -b` 范围内，因此仓库里没有任何东西对这些代码做类型检查；它的测试跑在 vitest 下，而 vitest 是剥离类型而非检查类型。这次新增的模块是用一次独立的 `tsc --noEmit` 检查过的。给网关补一个 `tsconfig` 是值得做的，但不属于这次改动。

原始设计里属于发布运维的那一半——由 change-scope 驱动的构建分阶段、构建锁、以及网关自重启——是刻意没有包含在内的。那部分会碰构建系统并杀进程，与读写三个 YAML 文件的影响半径完全不同，混在一起会让故障难以归因。

## 测试

`gateway/tests/admin-features.spec.ts` 覆盖目录与组装 Loader 行的校验、完整功能行 overlay、显式重新开启、目录新增行和启动指纹变化。`gateway/tests/admin-routes.spec.ts` 覆盖角色功能 API、管理员授权、审计输出，以及管理台暴露的待重启状态。
