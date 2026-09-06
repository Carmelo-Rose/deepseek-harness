# Agent Note: 按源归一化声明身份校验跨面引用

Status: implemented

[English](2026-09-05-cordis-catalog-cross-face-declaration-matching.md) | 中文

## 问题

`gen-cordis-inspect-catalog`（经 `verify-cordis-inspect-catalog`，属 `pnpm run doc-sync` 的组成部分）对 `dsh-api-workspace-controller` 的 `client` 面报 `TypertAnalysisError`：

```
reference to ManagedWorkspaceCandidate crosses a package or face without an explicit import
```

`client` 服务在 `IWorkspaces.listManagedCandidates()` 中使用了来自单面 `host` 包 `dsh-managed-workspaces` 的 `ManagedWorkspaceCandidate`。分析器的 `packageExportName` 用 **TypeScript 符号实例同一性**（`this.resolveSymbol(candidate) === symbol`）将解析出的导出符号与引用处符号比对来校验跨面引用，结果拒绝了该对。

根因是**跨 program 的符号实例漂移**，而非缺少导出。跨面检查运行在 client 分析器的 checker 中，其 `programHost` 按面缓存解析后的源文件。对 `dsh-managed-workspaces`，client program 把 `@deepseek-ai/dsh-managed-workspaces/types` 解析到**构建产物 `lib/types/types.d.ts`**，而导出源（package.json 中 `./lib/types/types.d.ts`）又经 `sourcePathForExport` 映射回 **`src/types.ts`**——于是同一被声明实体在引用两侧得到**不同的 `ts.Symbol` 实例**。两侧的同名导出（`ManagedWorkspaceCandidateId`、`ManagedWorkspaceCandidate` …）都存在，严格实例相等是唯一失败的判定。其他包（`dsh-session`、`dsh-workspace`）在 client program 中解析到各自 `src` 源而通过；`dsh-managed-workspaces` 是唯一 `./types` 子路径落到构建产物上的包——因为该清单子树经 `tsconfig.client.json` 的 composite project reference 触达。

## 决策

跨面导出校验改用**源归一化的声明身份**比对，而非要求符号实例相等：

1. `packageExportName` 保留严格 `resolveSymbol(candidate) === symbol` 匹配作为快路径（对既往每一条被接受的引用行为不变）。
2. 严格身份失败时，若 `semanticSameDeclaration(candidate, 引用处符号)` 成立则接受该导出候选：两者经别名解析后，在同一**源**位置声明同名的同一实体。
3. `declarationSourceKey(symbol, root)` 生成该位置键：声明的仓库相对路径，其中构建产物 `lib/types/…` 重写为对应的 `src/…` 编写路径（与 `sourcePathForExport` 的映射一致），并附上声明名。于是无论分析器两侧读自构建产物还是源码，符号都可比对相等。

该检查仍证明请求名**确实由目标包子路径导出**——回退并不削弱包导出校验，只是去除了对不跨 program 边界的程序内符号实例同一性的依赖。

## 备选方案

- **把 workspace client 改为引用 host 聚合值类型**：先试过；生成器随后把同包 re-export 判为"crosses a package or face without an explicit import"，因为 `authoredExportName` 只能从显式 import 恢复模块说明符。缺陷在分析器，不在 client 面。
- **把 `dsh-managed-workspaces` 标为 dual-face 包**：会让其类型走 client 注册，但该包本就是 host 面向；为一个分析器缺陷凭空造 client 面会扩大导出面。
- **把修复限定在 `dsh-managed-workspaces` 一个包**：per-package 变通会让任何未来经构建产物触达 `./types` 的包重蹈同样的隐性失败。

## 后果

- `verify-cordis-inspect-catalog` 现可完成，`pnpm run doc-sync` 在 `merge/official-main-into-pipeline` 上转绿（33/33）——该分支自上次主线集成就带着此失败。
- 暴露此前被掩盖的违规：跨面检查不再中途中止后，生成器在同一门禁中又揪出第二个预存问题——`ctx.conversation.composerToolRoster` 缺 `@returns` JSDoc，已补；`cordis-client-runner` 生成目录也已刷新到最新输出。目录 diff 还顺带拾取了自上次成功再生成以来漂移的描述文案（如 `directory-picker` 备注、`ISession.engage()`），均为生成侧的同步更新。
- 回退只比对声明源路径与名字；目标子路径上缺失导出名的引用绝不会被放过。

## 测试

- 当前树上 `pnpm run verify-cordis-inspect-catalog` 通过。
- `pnpm run doc-sync` 33/33 全部通过。
- 全套 typert 单测通过（210 通过、28 跳过）——导出形式、cross-face、合并、渲染等 spec 无回归。
- 仓库级 `pnpm run typecheck` 与被改动文件的 oxlint 均通过。