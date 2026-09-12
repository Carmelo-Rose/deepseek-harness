# Agent Note: 客户端 contract 层面向兄弟域

Status: implemented

[English](2026-09-11-client-contract-reexport-layer.md) | 中文

## Problem

`verify-client-domain-graph` 对 `packages/client/<pkg>/src/client` 定了三条规则：只有组装文件（`apply.ts`、`index.ts`、`index.tsx`）可以跨域 import；一个域不得 import 兄弟域；唯一的例外是 **目标** 落在名为 `contract` 的目录内的 import——即第 0 层「共享契约 API（类型 + 槽位声明）」。

反过来读，这条规则让 contract 层无法完成它自己文件头所写的职责。一个以「面向某个兄弟域」为目的的模块，其源域是 `contract`、目标是那个兄弟域，于是在源侧构成违规，尽管目标侧是被豁免的。结果 `contract/` 只能放自包含的声明，永远不能放某个域共享 API 的再导出——可 `ui-conversation` 早就在用这种写法（`contract/composer-submission.ts` 从 `submission-settings.ts` 再导出 `BusyEnterBehavior`），其他客户端包也早已带着 `contract/` 目录。

两个包因此攒下 32 处违规，全都在绕开这层缺失的层：

- `ui-conversation`（11 处）。顶层 `service.ts` 直接伸进 `input/attachment-presentation.ts`、`input/submit-interceptors.ts` 和三个 `composer/tool-*.ts`；`skeleton/InputBar.tsx` 伸进 `input/editor/*` 与 `input/submission-policy.ts`。
- `ui-sidebar-documentpreview`（21 处）。顶层 `TextPreview.tsx`、`face.ts`、`store.ts` 伸进 `document/` 与 `text/`，并且 `code/`、`html/`、`image/`、`markdown/`、`pdf/`、`text/` 六个兄弟域各自直接取用 `document/contract.ts` 或 `document/registry.ts`。这个包连 `contract/` 目录都没有，共享 API 无处可绕。

## Decision

门禁豁免 contract 层的 **源** 侧，同时把缺失的那层补出来。

`checkPackage` 跳过首段路径为 `contract` 的文件，并在既有的目标侧豁免旁写明理由：面向兄弟域正是这一层存在的意义。文件头保留让该豁免安全的约束——contract 模块只能是再导出，且域不得反过来 import 再导出它的那个模块。

八个再导出模块承载共享 API：

- `ui-conversation/src/client/contract/`：`attachment-presentation.ts`、`submit-interceptors.ts`、`composer-tools.ts`（三个 composer 注册表合并为一个模块）、`input-editor.ts`、`submission-policy.ts`。
- `ui-sidebar-documentpreview/src/client/contract/`：`document.ts`、`registry.ts`、`text.ts`。

每个模块原样再导出所属域既有的声明与值——类型走 `export type { … }`，值走 `export { … }`，不改名、不包逻辑——于是模块图多了一层间接，行为零变化。随后 17 个文件改为经 contract 层 import 而非直连兄弟域：`service.ts`、`skeleton/InputBar.tsx`，以及上面列出的 15 个 `ui-sidebar-documentpreview` 文件。

该门禁的策略现在由测试钉住，而不再只有路径运算。`verify-client-domain-graph.spec.ts` 在临时目录里搭出一棵 fixture `src/client` 树，断言这些判定：`contract/` 源可以面向兄弟域；一个域不得 import 兄弟域；顶层非组装文件不得 import 域；组装文件可以；域可以 import `contract/` 内的目标；以及留在同一域内或离开 `src/client` 的 import 始终被忽略。

## Alternatives considered

- **把共享实现搬进 `contract/`。** 否决：那会让第 0 层成为实现的家，与「类型 + 槽位声明」矛盾，还要搬动仍归各域所有的代码，相比再导出没有任何收益。
- **保留那 32 处违规、规则不动。** 否决：`verify-client-domain-graph` 是静态泳道里的阻断门禁，分支不可能绿着交付。
- **改用让每个域内部放 `contract.ts` 的方式来豁免**（即 `document/contract.ts` 现有的形状）。否决：校验器以目录为键，而域内一个名为 `contract.ts` 的文件读起来像「这个域拥有一个并不属于它的契约」。`document/contract.ts` 仍可通过 `contract/document.ts` 抵达。

## Consequences

这两个包里的域间 import 现在多经过一个模块。再导出保留声明本体，因此没有消费方看到被放宽的类型，`tsc -b` 结果不变；代价是图里多出文件，以及共享 API 迁移时要多改一处。

豁免只在源侧，这意味着门禁不再检查 `contract/` 模块可以 import 什么。一个放在 `contract/` 下、携带真实逻辑而非再导出的模块会通过门禁。「只做再导出」这条规则写在校验器文件头、由 review 保证，而非由校验器机器检查——与本改动之前兄弟域规则所处的地位相同。

`verify-client-domain-graph` 现在对全部 22 个客户端包报告 `client domain layering clean.`，且测试除 `resolveClientImport` 之外也覆盖了策略本身。
