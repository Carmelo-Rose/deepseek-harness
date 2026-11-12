---
description: "面向需要收窄、配置或排查账号可选付费选项的用户与维护者，提供共享的逐组合权限解析器与每日用量计量。"
kind: "package-reference"
---

# @deepseek-ai/dsh-entitlement-policy

[English](README.md) | 中文

## 概述

使用本包可以决定一个组合在付费选项上能选哪些值，以及每天能花掉多少。消费方注册自己的取值词表——生图模型、输出档位、并行槽位数——本包只负责收窄，因此新增一项权限从不需要改动本包。什么都不配置的组合允许一切，这正是挂载它不会改变任何既有 profile 的原因。客户端从一条会话 projection 读取允许集合并隐藏自己不该提供的选项，而真正花钱的那个操作会再判定一次同样的决定，因此绕过 UI 的请求依然会被拒绝。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与推迟事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

### 何时选择

当一个部署需要给不同账号提供同一批付费选项的不同子集时选择本包——局域网网关的按角色租户后端是当前的消费方。当某个功能整体应该存在或不存在时请另选方案：组合直接去掉该功能的行，这会一并移除它的工具、服务与 UI。权限针对的是保留下来的功能的收窄。

### 最小配置

加载本包时给出以本地午夜结束配额日的时区。其余字段均为可选，省略即允许每个消费方声明的每一个值。

```yaml
- id: entitlement-policy
  name: '@deepseek-ai/dsh-entitlement-policy'
  config:
    resetTimezone: Asia/Shanghai
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `resetTimezone` | 无——必填 | 以本地午夜结束配额日的 IANA 时区；没有它，「每天」不指向任何确定的时间跨度 |
| `allow` | `{}` | 每个已声明键的允许取值；键缺席即不受限制 |
| `dailyLimits` | `{}` | 单个取值每个本地日可花费的单位数；取值缺席即不计量，也不会写入任何行 |

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-entitlement-policy)是每个受支持字段及其 JSDoc 的穷尽式真源。

### 声明一个键

消费方拥有自己的词表，并在挂载时注册它。该注册是一个 effect，因此会随其 fiber 一同释放。多个消费方可以用完全相同且顺序一致的词表注册同一个键；每个释放函数只释放自身注册，最后一次释放才移除声明。不同词表会被 `EntitlementDeclarationConflict` 拒绝，已有声明仍可使用。

```ts ignore-check
declare module '@deepseek-ai/dsh-entitlement-policy/types' {
  interface EntitlementMap {
    'image2.model': Image2ModelChoice
  }
}

ctx.inject(['entitlementPolicy'], (scope) => {
  scope.effect(() => scope.entitlementPolicy.declare('image2.model', IMAGE2_MODEL_CHOICES), 'image2: model entitlement')
})
```

请通过 `ctx.inject` 或 `ctx.get` 以可选方式注入，这样没有挂载本策略的组合会继续不受限制地运行，而不是挂载失败。

### 每日限额

限额按本地日统计某个取值的单位数。`check` 用剩余余额准入整个请求；`consume` 在单位真正产生的那一刻扣减。支持恢复的消费方使用 `consumeOnce(entitlementOperationId(outputId), charges, count)`，每次尝试复用同一个稳定产出 ID。该方法原子保存用量和 ID，首次提交返回 `true`，相同重放返回 `false`，进程重启或跨午夜也不会再扣减。同一个 ID 携带不同 charges 或 count 时，以 `EntitlementOperationConflict` 拒绝。准入仍是检查，不预留额度。

```yaml
config:
  resetTimezone: Asia/Shanghai
  allow:
    image2.model: ['gpt-image-2.5']
    image2.hdSize: []
  dailyLimits:
    image2.model:
      gpt-image-2.5: 100
```

配置一个消费方并不提供的取值，会在 `declare()` 处让该组合加载失败，并指明提供的集合。而一个没有任何消费方声明的已配置键无法在加载时失败——Cordis 没有任何钩子报告「所有插件都已挂载」——因此改由 [`verify-entitlement-keys`](../../../scripts/verify-entitlement-keys.ts) 在构建期拒绝它。

### 失败与恢复

`check` 返回拒绝而不是抛出，因此每个消费方各自把两种原因映射到自己的界面上。`not-allowed` 表示请求指名了本组合禁止的取值，读取 projection 的客户端从不会提供它，因此通常按格式非法处理。`quota-exhausted` 表示取值被允许但当天已花完，这属于正常使用，应当归入消费方已有的「一个工作单元失败」的展示中。配额日在配置时区的下一个午夜重置，无需清扫任务，也无需运维介入。

<a id="understand-the-implementation"></a>
## 理解实现

本节说明声明注册表、执行规则，以及持久化的用量行。

### 只收窄，不定义

`EntitlementMap` 是一个空的可合并扩展接口，因此词表与提供它们的消费方放在一起，本包从不指名任何模型、档位或数量。新增一项权限就是消费方里的一个 `declare module` 块加一次 `declare()` 调用，这里不需要任何改动。`allowedOf` 遵循同样的不对称：未声明的键读作空集而非不受限制，因为还没有任何东西说明它的词表是什么，凭空造一个会允许没有任何消费方提供的取值。

### 决定在哪里被执行

允许集合会送达客户端以便菜单隐藏不该提供的选项，但隐藏属于呈现，不属于执行。真正花钱的那个操作自己调用 `check`，因此在 UI 之外构造的请求——重放的历史行、直接的 Remote 调用、旧版客户端——会遇到同样的拒绝。Image2 因此判定它的两条路径：`generate` 针对新选择，`retrySlot` 同时针对 model override 和继承行自身模型的普通重放。

### 用量域

`entitlement_metering` 在一个全局值中保存每日用量和已提交操作 ID。所有 `consume` 和 `consumeOnce` 调用串行执行读取与持久原子替换，并发增量不会互相覆盖，写入失败时用量与去重记录都不提交。销毁时停止接收新写入，等待已接受写入完成后再关闭 domain。日期不是当前本地日的行读作零；操作 ID 跨日仍然有效。租户隔离来自后端根目录：网关给每个租户独立的 DSH_HOME，因此计数既不会在租户间泄漏，也不会因切换 workspace 而重置。

后继 domain 首次打开时，通过 domain API 一次性导入 `entitlement_usage` v1，并原子记录导入完成。旧声明和存储文档保持原样。后续打开使用后继数据，旧版软件无法读取其中的最新余额或操作记录。

### wire 视图

`entitlements` 会话 projection 携带每个已声明键的允许集合。它是所有消费方共用的一条通道，因此声明了键的模块无需自开 Remote 就能把收窄结果推送给客户端。没有任何事件会收窄权限——允许集合是进程生命周期内的组合事实——因此 fold 是恒等的，视图直接读取服务。每日余额不进入该视图：余额不是菜单，公开它会把剩余花费暴露给每一个读取 projection 的界面。

### 源码索引

| 关注点 | 源码 |
|---|---|
| 服务、收窄、计量 | [`src/index.ts`](src/index.ts) |
| 可合并扩展的键映射 | [`src/types.ts`](src/types.ts) |
| 持久化用量域 | [`src/spec.ts`](src/spec.ts) |
| 未知键构建门禁 | [`scripts/verify-entitlement-keys.ts`](../../../scripts/verify-entitlement-keys.ts) |

<a id="further-exploration"></a>
## 延伸阅读

- [`dsh-sandbox-policy`](../../sandbox/sandbox-policy/README.zh.md) 是本包沿用的形状：部署上限解析一次、向消费方广告、并在真正动作的那个操作里执行。
- [租户角色权限](../../../.agents/notes/implemented/architecture/2026-09-07-tenant-role-entitlements.zh.md)记录了配置本收窄所经由的按角色补丁机制。

<a id="model-experience"></a>
## 模型体验

无，因为它收窄的是人类在客户端里能选什么并计量用量：它不注册任何 prompt、schema 或结果文本，而因配额拒绝的消费方拥有它自己返回的措辞。

#### KV Cache 影响

不直接失效：本包不贡献任何请求 token，也绝不修改请求前缀，因此供应商的缓存复用不受影响。

## 已知限制与推迟事项

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了本包提供的权限面。它们是当前的包边界，而不是缺陷。

- **每个组合只有一套权限** ——权限是组合事实，而非逐会话、逐 agent 或逐用户的事实；要做出差异需要分开的组合，网关的按角色 overlay 正是这么做的。
- **只收窄，绝不放宽** ——组合无法添加消费方未声明的取值，因此 `allow` 只能缩小提供范围，绝不能扩展它。
- **只有按日粒度** ——计量周期是一个本地日历日；按小时、按周与滑动窗口既没有配置项，也没有行格式。
- **没有余额界面** ——剩余单位可在进程内通过 `remainingOf` 读取，但不会送达任何客户端，因此 UI 无法在限额拒绝之前告诉用户还剩多少。
- **操作记录保留** ——幂等操作记录不会过期；为了在延迟恢复时继续去重，记录数量随已提交产出 ID 增长。
- **已配置但未声明的键是构建期错误，而非加载期错误** ——运行时无法区分「尚未挂载」与「从未声明」，因此该检查由 `verify-entitlement-keys` 拥有，而在仓库之外组装的组合得不到它。

<a id="dev-note"></a>
### 开发备注

用 `pnpm exec vitest run packages/interaction/entitlement-policy/tests/` 运行本包的测试，用 `pnpm run verify-entitlement-keys` 运行键门禁。

本包不发布运行时 invariant companion：所有答案都在读取时推导——`allowedOf` 读实时声明注册表，`remainingOf` 读存储域——因此不存在会被缓存或复制的、可能产生分歧观测的关系；唯一的跨包关系（已配置的键与消费方声明的取值集合）由 `verify-entitlement-keys` 构建门禁拥有。
