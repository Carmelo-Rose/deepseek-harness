# Agent Note: 发布技能保留线上产物名的原始写法

Status: implemented

[English](2026-11-05-release-skill-keeps-deployed-artifact-names-verbatim.md) | 中文

## 问题

引用校验拒绝维护文件里出现提交标识符，好让文档用发布 tag 或 pull request 编号指向历史——这两种写法能在变基后的分支上存活，也能在公开代码仓与私有数据仓的拆分中存活。[这条规则](../../../../docs/AGENTS.md#repository-references)假定引用就是「看这次历史改动」的指针。

发布技能引用的不是这个。它的发布记录和它复制运行的示例脚本说的是线上产物：`D:\hyk_sort\releases\` 下的 runtime 与 gateway 目录、租户 registry 的 release id，以及一次发布跑完留下的临时切换计划文件。这些名字里嵌着那次发布构建所用的提交，而这个写法正是操作员复制的串、也是 registry 行匹配的键。发布脚本的用法是复制一份再改常量，改写过的那个常量会指向一个并不存在的目录或 release id。

## 决定

`.agents/skills/dsh-release/` 与 `vendor/`、冻结 Agent Notes 一起成为[引用校验](../../../../scripts/verify-repository-references.ts)的豁免前缀。豁免比较的是带结尾斜杠的目录路径，所以只覆盖这个技能的说明与示例脚本。其余维护文件照旧受规则约束：其他技能、`dsh-release-notes`、`packages/`、`apps/`、`docs/` 全部以及在用 Agent Notes。[文档规则](../../../../docs/AGENTS.md#repository-references)把这条豁免写在它点名的那道检查旁边。

## 验证

`scripts/verify-repository-references.spec.ts` 证明边界的两侧。路径级用例断言：发布技能说明文件或示例脚本里一个已解析的提交标识符不产生报告，而同一个标识符出现在 `.agents/skills/dsh-doc/SKILL.md` 或 `.agents/skills/dsh-release-notes/SKILL.md` 就在该行产生一条报告。仓库级用例搭一个真实的 Git fixture，把豁免与非豁免的技能文件一起加入索引，断言扫描只报告非豁免那条路径，于是已跟踪输入也真正走过前缀。`pnpm exec vitest run scripts/verify-repository-references.spec.ts` 跑这些用例，`pnpm run verify-repository-references` 在本仓库跑这项检查。

## 考虑过的替代方案

**把发布记录和示例常量改写成不含提交号的写法。** 不采纳，因为改写后的串不再匹配线上目录和 registry 行。这些脚本就从仓库里拿去跑，装饰性改名会打断一次发布流程，而记录也不再能证明每次正式发布带的是哪个提交。

**把发布台账搬进 `.agents/notes/archived/`。** 不采纳，因为归档 triplet 是冻结的，并且明确不作为当前权威，而这些条目装着下一次封印要用的指令，包括该从哪个 gateway 目录封印。冻结规则与在用规则不能共用一份文件。

**用占位符替换字面量。** 不采纳，因为提交在案的示例就是一次真实跑过的切换的记录，含它的计划与备份名。占位符既留不下可执行的示例，也留不下这份证据。

## 后果

这道检查不再拦得住未来这个技能内部把裸提交号当历史指针用的写法，所以该技能的内容仍要靠评审把关；评审据以放行的理由，就是同一个段落里点明的线上产物名。换来的是发布流程保留操作员照抄的名字、跑过的切换脚本保留证据价值，而规则在其余每一个维护路径上继续生效，包括紧挨着它的发布日志技能。
