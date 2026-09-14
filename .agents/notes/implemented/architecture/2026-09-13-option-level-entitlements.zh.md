# Agent Note: 选项级权限

Status: implemented

[English](2026-09-13-option-level-entitlements.md) | 中文

## Problem

[租户角色权限](2026-09-07-tenant-role-entitlements.zh.md)给网关带来了按租户的组合层，但一个角色对生图能表达的只有「有」或「无」：`member` overlay 直接禁用 `tool-generate-image`、`image2-mode` 与 `ui-image2`。那份笔记自己的「Deliberate non-goals」记录了原因——当时 Image2 还没有值得收窄的配置面。

现在有了。一次 Image2 运行要从五个模型里挑一个、选一个清晰度档位、在其中两个模型上选 effort 档位、从五种并行槽位数里选一个，还能选透明背景，这些轴相乘让一次点击的花费相差一个数量级。想让普通租户低成本生图的部署，可用的设置恰好只有两个：全开，或全关。全关也是约束花费的唯一手段，因为没有任何路径统计租户已经产出了多少。

agent 循环是第二个更安静的洞。`generate_image` 不接受模型参数，跑的是 kernel 默认模型，因此收窄模型对它毫无意义——但它烧的是同一个供应商的钱，而 agent 循环里一个不计量的工具就是一个无上限的工具。

## Decision

权限是对消费方自有词表的组合级收窄，外加对花钱取值的每日计量。

### 一个只收窄、从不定义的策略

`packages/interaction/entitlement-policy` 有意沿用 `sandbox-policy` 的形状：部署值解析一次、向消费方广告、在真正动作的那个操作里执行。`ctx.entitlementPolicy` 持有 `allow` 与 `dailyLimits`，两者都默认为空，即允许一切。这个默认值正是本包可以安全加入的原因：headless、CLI、SDK 与普通 web 应用都不需要组合任何新东西，也没有任何快照发生位移。

词表与消费方放在一起。`EntitlementMap` 是一个空的可合并扩展接口，因此 `image2-mode` 通过声明合并加每个键一次 `declare()` 调用来声明 `image2.model`、`image2.hdSize` 与 `image2.variants`，日后新增权限从不需要改动策略包。`declare()` 返回 disposer，因为注册表贡献是一个 effect。它还会用词表校验已配置的取值，因此角色文件里的 `gpt-image-3` 会让该租户后端在加载时失败——与既有的未知角色路径同样响亮。

它放在 `packages/interaction/` 而非新开一个 group，因为 `permission` 已经在那里，两者是兄弟：permission 管一个会话的沙箱能做什么，entitlement 管一个租户能选什么。只装一个包的 group 是投机结构；将来真出现 provider seam 时再提升成 `packages/entitlement/` 是一次重命名。

### 执行，而非呈现

允许集合通过 `entitlements` 会话 projection 送达客户端，因此 `Image2Chip` 从 projection 而非模块常量渲染三个菜单，而账号已不能运行的已存选择会被夹紧而不是被信任。选择 projection 而非给 Image2 单开一个 Remote，是因为这样通道是共享的：下一个声明键的模块无需接线就能获得客户端侧的收窄。

这些都不是执行。`image2-mode` 在真正花钱的地方判定同样的决定。`generate` 在 `resolveSelection` 之后判定，`retrySlot` 则判定它的**两条**路径——`model` override 与继承行自身模型的普通重放——因为降级后的租户不该靠老历史行继续跑上周的模型。`resolveSelection` 也会收窄自己的默认值：`IMAGE2_DEFAULT_MODEL` 是 `gpt-image-2`，因此禁用该模型的组合原本会把省略的选择解析成一个下一次检查就会拒绝的值。

### 在提交点计量

`entitlement_usage` 域（v1）为每个计量取值保存一行，键为 `<key>:<value>`，携带一个日期和一个计数。日期不是今天的行读作零，因此每日重置是一次读时比较——没有清扫任务、没有留存策略，行数也由计量取值而非运行时长决定。租户隔离是继承来的而非实现出来的：`json` 后端以 `dshHomePath('storages')` 为根，而网关本来就给每个租户独立的 `DSH_HOME`。

准入时用余额检查整个请求，但单位只在图片提交时才被花掉。在准入时扣费会让每一次 `retrySlot` 重复计费，因为重试重跑的槽位在原请求里已经付过钱了。按提交计数也是「每天多少张图」的诚实读法：失败的槽位什么都没产出。

`resetTimezone` 没有默认值。在部署说明由谁的午夜结束之前，「每天」不指向任何确定的跨度，而一个被默默假定的 UTC 会让这个方案面向的部署在下午重置。

### 收紧放在哪里

`gateway/tenant.cordis.patch.yml` 承载收紧的基线，`gateway/roles/admin.cordis.patch.yml` 显式放开它。反过来——每个角色各自写自己的收窄——在上一份笔记里已被否决，其理由至今成立：日后新增的角色若忘了写那一行，就会继承全部权限。`member` 不再禁用那三行生图；它采用基线的 allow 集合，配更低的每日上限，而这正是本次改动的全部要点。

策略只为网关租户组合。在 `packages/bundle/web-app/cordis.patch.yml` 里挂载它曾被考虑并放弃，因为 `resetTimezone` 是必填项，而对一个什么都不计量的 profile 来说，那里填不出任何诚实的值；缺席本来就意味着不受限制，而且这样还省去打开一个没人读的用量域。

### 针对未知键的构建期门禁

一个没有任何消费方声明的已配置键无法在加载时失败：服务只看得见消费方注册的键，而 Cordis 没有任何钩子报告所有插件都已挂载。因此拼错的键会静默地什么都不收窄，而这是仓库所禁止的。`scripts/verify-entitlement-keys.ts` 从声明合并中读出已声明集合，并拒绝其外的任何组合键。

## Deliberate non-goals

- **不做 effort 档位与背景权限。** 两者同样烧钱，而且 `sunburst` 能开到 `max`。它们不在本期范围内，而且禁掉模型已经间接禁掉了它的档位，因为只有 `flare` 与 `sunburst` 有档位。以后要加就是一个 `declare module` 块加一次 `declare()` 调用。
- **不做 per-user 权限。** 轴仍然是角色，与此前一致。
- **不做余额界面。** `remainingOf` 只在进程内；花完的限额通过既有的失败展示浮现，而不是新的配额 UI。
- **不做放宽。** `allow` 只能缩小消费方声明的范围。

## Alternatives considered

**把模型清单改成配置驱动。** 已否决：五个模型是一个 TypeScript union，`IMAGE2_MODEL_CAPABILITIES` 与供应商解析器都以它为键。把一个受类型检查的词表搬进 YAML 一无所得——权限层需要的是收窄这个清单，而不是定义它。

**用字符串键的权限袋。** 已否决，改用声明合并，这正是 `SessionEventMap`、`SessionProjectionMap` 与 `StorageForms` 保持可扩展而不失类型安全的既有做法。

**在准入时扣配额。** 已否决：如上所述，它会对重试重复计费。

**把配额拒绝渲染成 `local` 错误。** `errorSource: 'local'` 才是准确的分类，因为这次拒绝来自我们而非供应商。但仍然选择了 `vendor`，这是部署方的决定，好让花完的限额在网格里读起来完全像一次上游拒绝，而不像一个产品缺陷。代价是它出现的那一处来源分类不准确。

## Consequences

一个角色现在可以给普通租户一份便宜的生图子集加每日上限，而不必在整个功能与完全没有之间二选一。`member` 获得了它此前没有的生图能力，被收窄为标准清晰度下的两个模型、每次至多两个槽位，以及低于共享基线的每日限额。

此后任何提供付费选择的模块，只需一个 `declare module` 块、一次 `declare()` 调用，以及在花钱的那个操作里一次 `check`，就能获得同样的待遇——客户端侧的收窄已经由共享 projection 承载。

`generate_image` 现在在 `generateImage.images` 下被计量。该键的词表只有一个成员，因为这个工具不提供任何选择；它存在是为了被计数，而不是被收窄。

## Testing

权限包的测试覆盖了：不配置的组合允许一切、收窄顺序、`declare()` 处的响亮失败、重试不会重复计费的提交时计量、跨日边界的按时区重置、一个未声明的键会让 charge 不经判断直接放行，以及投影在一次无关事件上的恒等折叠，还有声明与用量域两者的处置。`image2-mode` 的测试覆盖了三条轴上的准入、收窄后的默认值（包括在一个仅支持高清的模型上跳过被禁止的尺寸继续往下走）、`retrySlot` 的两条路径——降级重放那一例会在第一个组合的存储根之上启动第二个组合，因此它拒绝的是一条真实的历史行而不是构造出来的行——以及在普通模型轴和高清尺寸轴上的配额拒绝，包括一次 `retrySlot` 自身的重试再次花费已耗尽的余额。`tool-generate-image` 的新测试针对它单成员的 `generateImage.images` 键覆盖了同样形状的准入与计量：在调用供应商之前就拒绝，以及只计量真正提交了图片的槽位。门禁有自己的测试，证明它会拒绝拼错的键，也不会把每日限额的取值误认成键。

`gateway/tests/tenant-role-entitlements.spec.ts` 与 `gateway/tests/managed-workspace-composition.spec.ts` 断言了已发布的 `member`／`admin` 覆盖层，以及共享租户覆盖层中插入的 `entitlement-policy` 行；这两个文件现在已经接入默认的 `pnpm run test` 收集范围（`vitest.config.ts`），在本决策最初落地时它们并未被收集。既有的、与权限无关的 `image2-mode` 与 `tool-generate-image` 测试未作改动且依然通过，这就是「不组合任何策略则什么都不变」的证据。
