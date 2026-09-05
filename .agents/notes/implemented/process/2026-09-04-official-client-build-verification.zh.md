# Agent Note: verify-official-client-build 部署门禁

Status: implemented

[English](2026-09-04-official-client-build-verification.md) | 中文

## Problem

官方部署 profile 是构建期选择：`ui-brand-official` 在 `apply()` 首行按 `DSH_CLIENT_BUILD_PROFILE` 提前返回，因此默认 profile 的产物树会让所有品牌槽位回落为内置占位。浏览器加载的是各包的 `lib/client.js` 与 `apps/web/dist`，不是源码，所以 checkout 可能持有正确源码却仍在提供默认 profile 的产物树，而没有任何单一命令能告诉部署运维磁盘上的树是否真的是官方构建——区别只能靠肉眼检查渲染出的标记。[客户端构建环境](../../implemented/architecture/2026-08-18-client-build-environment.zh.md) note 已经拥有记录与产物摘要；缺失的是消费门禁。

## Decision

`pnpm run verify-official-client-build` 运行 `scripts/verify-official-client-build.ts`，这是一个部署门禁：按完整的官方公开环境读取客户端构建记录，并在以下情况下以非零状态退出——记录缺失、profile、标题、版本或 commit 不匹配（例如拉取后未重新构建、产物树对应其他 commit）、或记录写入后被局部构建改动的产物。built Web 启动测试（`apps/web/tests/built-boot.expected.e2e.ts`）在其官方分支固定官方产物树：注册的 hero 标记以 34px 渲染，内置 fish 缺席。该分支不再断言 sidebar 标记，因为 sidebar 在两种 profile 下都回落到同一张 Baoluo 图片、无法区分；hero 是唯一能区分的品牌槽位。

## Alternatives considered

**不做门禁、直接信任源码与记录。** 记录本身不描述浏览器加载的产物树；之后的局部构建可以改写记录覆盖的产物而不替换记录，源码也无法说明实际构建了什么。按精确官方环境读取记录可在部署实例启动前拒绝这些状态。

**每次启动前强制完整重建。** 重建是昂贵路径，`pnpm run build:official` 已经负责写入记录；验证命令让确认产物树变得廉价且可重复，而不是强制重建。

## Consequences

官方部署现在拥有一个机械门禁：记录缺失、profile/标题/版本/commit 不匹配或局部重建都会失败；另有 web 启动断言，在官方产物树悄然丢失品牌插件时失败。代价是一个新脚本、其 package.json 入口、一节文档，以及只在官方构建记录下执行的 web 启动分支——CI 运行默认 profile，因此该分支不在 CI 中执行；引用改造前 Baoluo SVG 标记的过期 sidebar 断言已作为过期内容移除。
