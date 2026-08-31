# Agent Note: Baoluo 产品身份覆盖模型可见层

Status: implemented

[English](2026-08-31-baoluo-product-identity.md) | 中文

## Problem

浏览器品牌改造（2026-08-22-baoluo-browser-branding）只覆盖了 Client UI 层：侧边栏、Hero、manifest 与 favicon。模型可见的身份层仍写 DeepSeek Harness，因此部署后的产品在系统提示词、Web 朝向、源码检出、欢迎声明与官方构建标题等各自硬编码处，仍对模型宣告其运行于 DeepSeek Harness，而所有面向人的界面都已显示 Baoluo。

## Decision

现在，每一处模型可见或用户可见的 Web 表面都改用 Baoluo 产品身份，核心包则保留上游默认。

- `packages/bundle/web-app/cordis.patch.yml` 设置 `system-prompt.includeHarnessIdentity: false`，并把身份写进部署人格：`You are an AI coding agent powered by Baoluo Harness and the {{model}} model. Your working directory is {{cwd}}.` 该方案复用官方已有的 `includeHarnessIdentity` 开关，而非改动 core 默认。
- `packages/bundle/web-app/src/index.ts` 将 `app:web-surface` 朝向行改写为 `Baoluo Harness Web GUI`，`DSH_WEB_URL` 的 bash 变量描述同样改写。
- `packages/boot/app-boot/src/index.ts` 将源码检出命名改为 `The Baoluo Harness implementation checkout`。
- `packages/client/ui-settings-models/src/client/locales.ts` 与 Web 欢迎 golden 将欢迎声明正文改写为两种语言的 Baoluo 文案。
- `scripts/client-build-environment.ts` 将官方 `DSH_CLIENT_TITLE` 设为 `Baoluo Harness`，与 `apps/web` 的 Vite 默认值一致。

核心默认不变：`packages/core/system-prompt` 保留其官方身份开场白及相应测试，因此 CLI/SDK 与非 web profile 仍读到 DeepSeek Harness。只有 Web 组合通过其 patch 层选择退出。模型的来源检出行（"inspect or extend DSH itself"）、内部诊断与 session 引用中仍会出现 DSH 缩写——这些是技术标识，而非产品名。

## Alternatives considered

**全局硬替换所有 `DeepSeek Harness` 字符串。** 否决：它把与上游的最大差异面翻倍，使后续每次合并都更痛苦；对用户从不可见的内部 JSDoc、文档、包描述与 SDK 诊断也无必要。

**给 `dsh-system-prompt` 增加可配置 `productName` 字段并贯通 web-app、app-boot、locales 与构建记录。** 暂缓：改动面最大（schema + catalog + 新测试），只为本次部署一次性硬编码的值；后续多品牌 fork 可在不触碰本次已生效行为的前提下引入。

## Consequences

新建的 Web session 在模型请求中渲染 Baoluo 身份与朝向，模型不再从提示词中复述 "DeepSeek Harness"。Web 欢迎声明与官方构建标题与浏览器标题一致。session/sdk 快照保留默认身份，因此只需重录 Web 快照。后续需要其他产品名的部署：或直接改人格加三段 Web 文案，或引入暂缓的 `productName` 字段。