# Agent Note: 维护中的 `.mjs` 脚本按只查语法的 Oxlint 规则档接受检查

Status: implemented

[English](2026-11-06-mjs-scripts-lint-under-syntax-only-rules.md) | 中文

## 问题

`.oxlintrc.json` 把 `**/*.mjs` 写在 `ignorePatterns` 里，而它 `overrides` 中每一条规则块选中的都是 `{ts,tsx}`。两处排除叠在一起：`.mjs` 文件既被忽略名单排除，也不在任何规则块的选取范围内，于是命中的规则数为零。`pnpm run lint` 对这些文件不报任何结果，而这份报告读起来像是覆盖到了。

真正在维护的可执行脚本正是这一类：`.agents/skills/dsh-release/scripts/` 下负责封印与核对的发布驱动、`.agents/hooks/` 里的钩子进程、`.github/` 的策略作业、`apps/desktop/` 的打包与更新辅助脚本，以及 `snapshots/` 里录制会话的回放脚本。没有人检查它们之后，重构留下的残渣就开始堆积——调用已经删掉却还留着的导入说明符、没有任何读取方的收集数组、以及故意弃用错误对象的 catch 形参。

## 决定

`**/*.mjs` 从 `.oxlintrc.json` 和不依赖项目的暂存档 `.oxlintrc.staged.json` 的 `ignorePatterns` 中移除，于是 pre-commit 与 `pnpm run lint` 都会选中这些脚本。第十条 override 选中 `**/*.mjs`，套用共享严格规则块里的八条只查语法的规则：`no-var`、`prefer-const`、`prefer-rest-params`、`prefer-spread`、`no-array-constructor`、`no-unused-expressions`、`no-unused-vars`、`no-useless-constructor`。

这条 override 带着两个 TypeScript 块没有的规则选项。`prefer-const` 设了 `ignoreReadBeforeAssign`，因为脚本会先注册回调、再赋值给那个回调读取的绑定，而 `const` 无法表达这种写法。`no-unused-vars` 设了 `ignoreRestSiblings`，因为用 rest 投影来剔除字段就是纯 JavaScript 的字段过滤写法。两者在 TypeScript 块里保持严格，因为那两种写法在那里都不出现。

`@stylistic`、`sonarjs` 和 `typescript/*` 对 `.mjs` 继续关闭。Oxlint 不为这些文件解析 TypeScript 工程，类型感知的规则块无从生效；仅排版规则一项就在 255 个受版本管理的 `.mjs` 文件里报出 6173 条结果，且集中在 `apps/desktop` 的打包脚本和会话快照 fixture 上——照单全收会把查缺陷的结果埋进一次对录制材料的重排。按路径设定的排除依然有效，`vendor/**`、`native/**`、TypeGraph 的语法 fixture 以及随包的 Claude Code 示例 mods 各自保留原有写法。

## 验证

`scripts/oxlint-contract.spec.ts` 在仓库配置下写入两个 `.mjs` 探针，把边界的两侧都钉住：有缺陷的探针退出码为 1，并报出 `eslint(no-unused-vars)` 与 `eslint(no-var)`；豁免的探针——一个先读后赋值的绑定加一次 rest 投影——退出码为 0。`scripts/lint-rule-fingerprint.spec.ts` 把这一档钉成 `script`，八条规则并附自己的摘要；它的「只含被忽略文件」用例现在选 `packages/client/tsdown.client.ts`，因为 `.mjs` 路径已经不能再演示被忽略的选取。

首轮扫出的 26 条结果里，18 条属于普通规则，8 条属于 `sonarjs(duplicates-in-character-class)`。没有被任何选项豁免的 13 条已经修掉：从发布驱动和权限钩子里删去不再使用的导入说明符，从桌面端更新 fixture 里删去没有读取方的 `messages` 绑定，并按共享严格块本就接受的 `_` 前缀重命名那些刻意丢弃的 catch 与回调形参。

## 考虑过的替代方案

**放开 `.mjs` 并继承完整的排版规则。** 否决，因为一次就要面对 6173 条结果，其中多数落在录制会话的 fixture 和桌面端打包辅助脚本上，重写它们不是本次改动的主题。没人能通过的门禁，下周就会被加一条排除。

**保留全局排除，另加一条只点名 `.agents/skills/**` 的 override。** 否决，因为这个缺口是按文件扩展名形成的，不是按目录：钩子、GitHub 策略作业和桌面端辅助脚本带着同样的残渣，而一份目录白名单意味着仓库每接纳一批新脚本就要再加一次例外。

**只靠 `node --check` 和脚本自己的测试。** 否决，因为语法检查看不见没人读取的绑定，而且这些脚本里有一些根本没有测试入口——发布驱动只在一次封印过程中运行。

**对所有 `.mjs` 跑 `--fix` 并打开排版规则。** 否决，因为它会重写录制会话的 fixture 和真正执行过的发布示例脚本，而这些文本的确切写法就是一次封印产出的证据。

## 后果

任何维护中的 `.mjs` 里出现死绑定或未使用的导入，现在都会让 `pnpm run lint` 和 pre-commit 的暂存检查失败；同一套规则也到达了录制会话的回放脚本，所以一个开始生成未使用绑定的生成器会表现为一次 lint 失败，而不是悄悄漂移。

代价照旧点名。`.mjs` 保留自己的排版：缩进、引号和行长规则都不作用于它，因此脚本的布局不像包源码那样被强制。`sonarjs` 的重复检测也到不了 `.mjs`，`.github/issue-management/rules.mjs` 里 8 处重复的 `[A-Za-z0-9_.-]` 字符类因此仍然留着。`**/*.js` 依旧写在 `ignorePatterns` 里，42 个受版本管理的 `.js` 文件维持原来的状态：命中零条规则。
