# Agent Note：Image2 检查点并入「保留词汇表」

Status: implemented

[English](2026-09-14-image2-retained-session-vocabulary.md) | 中文

## 问题

`image2/job-start`、`image2/job-progress`、`image2/job-end` 是普通的事件日志（log-only）类 Session 事件：它们记录持久、可重放的检查点，对派生表面不产生任何贡献。本仓库为这种形状专门设计的词汇增长机制是逐事件的 `ignorable` 标记，而这一个它带不动。第一方写入方不会通过 `Session.append` 设置 `ignorable`；而且历史拒绝本来就不看该标记 —— `packages/session/session-format-v0-to-v1/src/validation.ts` 抛的是 `format v0 contains unknown historical event type … migration refuses unknown historical events even when ignorable`。凡是冻结清单里没有列出的类型，一律被直接拒绝，而不是降级处理。该标记在词汇增长中的定位归[版本机制决策](2026-08-10-session-log-version-mechanism.zh.md)所有；对历史未知类型的拒绝规则归[alpha 拒绝决策](2026-08-31-alpha-historical-unknown-event-refusal.zh.md)所有。

Image2-mode 于 2026-08-21 作为提交 `2fb2e0b4f0` 落地，该提交是当前分支 `HEAD` 的**首父祖先**，且其中 `SESSION_FORMAT_VERSION` 的值仍是 `0`。此后写入常量于 2026-08-31（`d1521ea783`）升到 1、2026-09-01（`f99b06eaed`）升到 2、2026-09-06（`f7a6221158`）升到 3。也就是说，同一条写入血缘跨三个已发布世代都在发出这些检查点，而 `2fb2e0b4f0` 并不是 `origin/main` 的祖先，因此没有任何已发布版本携带它们：受影响的 Session 是本分支自身构建在 2026-08-21 至 2026-09-06 之间写下的那些。

这些 Session 当时根本无法打开。V1→V2 边的 `retained` 集合是从 `RELEASED_V0_EVENT_DISPOSITIONS` 推导出来的，所以同一套拒绝同时作用于 v0、v1、v2 三种来源；只在某一个较晚的边上登记这三个事件，只能修好其中最新的一代。

## 决策

这三个事件加入 `packages/session/session-format-v0-to-v1/src/dispositions.ts` 中的 `RELEASED_V0_EVENT_DISPOSITIONS`，也就是**保留清单**，而不是某个相邻边 —— 因为同一个写入方在这三个世代都是当前世代时就在发出它们。V1→V2 边已经从该表推导自己的 `retained` 前缀，因此先前只在 v2 声明的三个条目被删除而不是重述：现在一份定义同时服务 v0、v1、v2，后续的边继续继承。它们的载荷形状与写入方实际发出的完全一致，所以相邻转换本身没有任何位移。

嵌套载荷语义归共享的冻结校验器 `assertReleasedPayloadSemantics` 所有 —— 每条已发布边都以自己的版本号调用它 —— 并与 `packages/media/image2-mode/src/types.ts` 里的 `Image2JobEventData` 声明对齐：必填的是作业身份与提示词，可选的是编译后的提示词与模型选择，字面量词表是宽高比与变体数，整轮快照携带槽位数组、成功/失败计数、停止标志、厂商模型，以及可选的高清输出尺寸。槽位上的可选图片引用、失败文案、失败来源、厂商原文细节与单槽模型覆盖都只在存在时校验，因为检查点会记录处于各种状态的槽位。

`packages/session/session-format-v0-to-v1/tests/validation.spec.ts` 是该校验器载荷语义的拥有测试，而它的可执行夹具清单必须与冻结类型清单逐项相等，因此一个 `image2Checkpoint()` 构造器同时服务三种类型，嵌套变异扫描现在也会走遍它携带的每个成员。同一份 spec 还证明该检查点能通过 `restoreV0ToV1` 与 `restoreV1` —— 这正是本决策要防住的那个回归。`packages/session/session-format-v1-to-v2/tests/validation.spec.ts` 证明它经 `assertReleasedV2Artifact` 被准入，覆盖两种模型/画质路由、写入方并不设置的 `ignorable` 信封，以及 20 条嵌套漂移拒绝用例；`packages/session/session-format-v2-to-v3/tests/admission.spec.ts` 证明该检查点作为可忽略的事件日志事件迁移进当前格式。

## 考虑过的替代方案

**把这三个事件交给 `ignorable` 标记。** 版本机制记录确实把该标记列为普通词汇增长的载体，但它是外部插件路径写入的，第一方 `Session.append` 不写；而且历史拒绝有意不看标记、直接拒绝未知类型。它救不了一个不在清单里的类型。

**只把事件登记在 V2→V3 边上，也就是本次改动最初的形状。** 它修好最新的前当前世代，却让同一写入方产出的 v0 与 v1 Session 继续被拒，而且之后每条边都得重述一模一样的形状。

**分配一个新的格式版本号。** 写入版本号描述的是结构 —— 行、信封与表面如何排布 —— 而普通事件新增一点都没动这些。为一个事件日志检查点花掉一条结构边，等于让每个读取方替一个词汇事实买单。

**就让这些 Session 打不开。** 它们是持久用户数据，而 image2 检查点恰恰是那种不可能危险的未知：它不携带表面操作、不携带来源引用、也不携带日志其余部分赖以解读的坐标。拒绝它保护不了任何下面那条载荷校验没有保护的东西。

**改写历史日志、把事件删掉。** 已提交世代按政策必须逐字节保留，仓库的方向是迁移读取方，而不是改造已记录的字节。

## 后果

已发布的 v0、v1、v2 清单现在会准入三种它们的原始写入方从未发出过的事件类型。这是刻意的代价：这些清单不再是各世代写入方词汇的字面普查，而是读取方解读该世代时必须具备的词汇。另一条路 —— 为一个事件日志新增开一条结构世代边 —— 是把成本转嫁给此后每一个读取方。可执行夹具清单的计数断言从 51 变为 54，而它本来就该被当作它本来的样子来读：已登记类型的普查，不是写入方能力的普查。

已发布 `main` 的行为没有任何变化，因为 Image2 从未进入那条血缘。变化在于本分支自己先前的 Session —— 一个尚未部署的特性在三个不同表头下写下的那些 —— 又能打开了。未来 image2 若新增字段，仍然需要在首次写出它的那条边上走自己的准入路径；这张表只对已经存在的检查点形状负责。

本笔记是对[已发布格式迁移决策](2026-08-31-released-session-format-migrations.zh.md)的细化 —— 该决策保持有效，继续拥有冻结清单与相邻转换 —— 它说明的是：当发出某个普通第一方事件的写入方横跨多个世代时，该事件应登记在哪里。它不取代该决策的任何规则，也没有任何已归档笔记覆盖本机制。
