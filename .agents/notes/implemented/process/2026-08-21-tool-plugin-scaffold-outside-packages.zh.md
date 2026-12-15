# Agent Note: 工具插件脚手架放到 packages 之外

Status: implemented

[English](2026-08-21-tool-plugin-scaffold-outside-packages.md) | 中文

## Problem

新建单一职责、面向模型的工具插件需要一套最小的包面：`name` / `inject` / `Config` / `apply`、`defineTool`、`src/invariant.ts`、一份 HMR + schema 测试，以及合法的 `package.json` / `tsconfig.json` 对。先前的复制来源是 `packages/demo/tool-example`，但该位置无法承载可复用的脚手架：根 workspace 是 `packages/*/*`，因此放在 `packages/demo/tool-*` 的包会被接入 pnpm，被工具包 glob `packages/*/tool-*` 匹配，并被 `verify-tool-catalog` 捕获；它还会与 `packages/examples/` 争夺「demo」这个词。

## Decision

可复用的脚手架位于 `.agents/templates/dsh-tool-plugin/`，在 workspace glob 与 `tool-*` 扫描之外。可复制的包放在 `pkg/` 之下，模板根目录带一份简短说明文件 `.agents/templates/dsh-tool-plugin/README.md`，写明复制目标、替换表以及 cookbook 接线清单（`TOOL_PACKAGES`、`tsconfig.host.json`、组 README、`pnpm install`）。

[工具插件模板](../../../templates/dsh-tool-plugin/README.md)说明复制流程：把 `pkg/` 复制到 `packages/<group>/tool-<name>/`，替换 `__PKG__` / `__PLUGIN__` / `__TOOL__` 占位符，填入业务逻辑并接线进仓库。`docs/cookbook/adding-a-package.md` 与 `docs/cookbook/adding-a-tool.md` 让单一职责工具插件指向该模板，而不是从 `packages/core/tools` 复制。

脚手架保留最小插件面、空 `Config` 以及仅存在于模板中的 `execute()` 主体——它会抛出明确的错误，直到真实逻辑替换它。调用外部服务的工具从 `packages/media/tool-image-to-prompt/src/index.ts` 复制 `baseUrl` / `apiKeyEnv` / `model` / `timeoutMs` 字段（含默认值）；模板不附带伪造的默认业务字段，也没有「not implemented」断言。测试只锁定 schema 与 HMR 释放，包 README 对遵循 Model Experience 与 Known Limitations 结构。

## Verification

由于 `.agents/templates/` 位于 `packages/*/*` 之外，`pnpm install` 能完成且不会接入模板包。`pnpm run doc-sync` 覆盖 cookbook 对与 Agent Note 对；`verify-translation-pairing` 记录两者。`packages/demo` 不复存在，glob `packages/*/tool-*` 不再匹配任何 `tool-example`。

## Alternatives considered

**新建 `demo` 包组。** 被否决，因为分组只是纯容器，位于其下的包仍然是真实的 workspace 包，脚手架仍会与 workspace 和工具目录冲突。

**用 `packages/experimental/` 当模板。** 被否决，因为 experimental 包是排除在正式发布之外的私有原型，不适合作为发布版工具插件的复制来源。

**继续从 `packages/core/tools` 手抄并仿照 `tool-image-to-prompt`。** 被否决，因为那样每个包都要重新推导最小插件面，形态容易漂移；一份维护良好的可复制脚手架让接线成为单一来源。

## Consequences

工具插件作者复制一份维护中的脚手架并替换占位符，而不是凭记忆重新组装包，因此跨包的最小插件面漂移减少，同时 vendor HTTP 不进入通用骨架。模板本身不新增任何 lockfile 或 workspace 条目。
