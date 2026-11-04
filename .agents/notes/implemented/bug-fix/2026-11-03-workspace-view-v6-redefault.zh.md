# Agent Note: 工作区视图换键重新套用最近优先默认值

Status: implemented

[English](2026-11-03-workspace-view-v6-redefault.md) | 中文

## Problem

Session 列表默认按最近更新排列。2026 年 8 月的一次改动把 `orderBy` 的初始值设为该模式，但持久化键仍是 `dsh.workspace.view.v5`。存储引擎会用整份持久化数据覆盖 `init`，而解析后的键就是存储身份，所以已经写过 v5 条目的浏览器保留自己存下的模式，永远读不到新默认值。已发布的默认值只作用到新浏览器，并且只要键不变，之后任何默认值改动也到不了已有存储。

## Decision

`createWorkspaceViewStore` 改用 `dsh.workspace.view.v6` 持久化，并在尚不存在 v6 写入时从 v5 条目播种 `init`。迁移只重新决定 `orderBy`，将其定为 `updated`；`groupBy`、`groupExpansion`、`sessionOrderByAccount` 和 `archivedFilter` 原样继承，因此随后再次选择手动排序时恢复的是保存过的位置，而不是该浏览器上次显示的时间顺序。

缺失、不可读或无法解析的 v5 条目会输出一条 `console.error` 后采用普通默认值。这正是引擎自身的重灌姿态：`attachPersistence` 读取 `localStorage`，用解析结果整体替换状态，失败时记录日志并保留 `init`。回读旧键不增加任何结构校验，因为写入路径保存的就是存储快照本身，引擎也从未校验过它。

## Alternatives considered

**在同一个 v5 键下改写已保存的模式。** `defineStore` 只接受一个 `init` 值和一个键名，不提供迁移钩子，所以修补只能由拥有该存储的组件之外的代码去改 `localStorage`。它还会用派生值覆盖用户唯一一份视图记录，一旦迁移判断错误就无法还原。已否决。

**保留 v5，让已有浏览器停在手动排序。** 这会把默认值变成只对新浏览器成立的事实，把用户分成两种模式且没有收敛路径，并让以后每次默认值改动重复同样的问题。已否决。

**连同保存的序列一起整体重置。** 保存的位置不受模式选择影响，手动排序会直接读回它们。为了决定默认打开哪种模式而丢弃用户自己排好的布局，损失超出必要。已否决。

## Consequences

- 已经选过手动排序的现有浏览器只会有一次显示最近更新，其序列保留；没有存储条目的浏览器不受影响。
- v5 条目留在 `localStorage` 中，一旦存在 v6 写入就不再被读取。没有路径删除它，而 v6 的读取归引擎，不属于迁移。
- 在一次视图变化产生 v6 写入之前，回读旧键每次创建存储都会执行，所以从不改动视图设置的浏览器会不断重新导出同一份迁移状态。该结果幂等，注释里的「一次」说的是对状态的影响次数，不是读取次数。
- 不写 `docs/upgrade-guide` 条目：该范围只枚举 Session 日志、SQLite 存储和用户数据目录，浏览器 `localStorage` 不在其中。用户可见行为由 [packages/client/ui-workspace/README.zh.md](../../../../packages/client/ui-workspace/README.zh.md) 两种语言共同承担。
- [`workspace-browser.client.spec.tsx`](../../../../packages/client/ui-workspace/tests/workspace-browser.client.spec.tsx) 钉住迁移后的模式与继承的序列、坏 JSON 条目的回落路径及其错误行，以及迁移后重新选手动排序时在下一次挂载仍然保持手动。
