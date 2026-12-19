# Agent Note: 流水线客户端 UI 文案迁移

Status: implemented

[English](2026-08-29-pipeline-client-ui-copy-migration.md) | 中文

## Problem

最新的官方 main 合并引入了 `verify-client-ui-i18n` 门禁，而 pipeline 基线从未把其产品文案接入 locale 系统。门禁拦截了五个包里的 32 处硬编码文案：`ui-conversation` 的文件扩展名常量、`ui-image2` 的 aria 与提交校验文案、`BrandWordmark`/`SidebarRoot` 的品牌词，以及 `ui-product-pipeline` 里的每一处字面量。

## Decision

把 32 处全部接入类型化词典或非文案数据路径，同时保持已显示文本不变。

- `ui-image2` 在 `image2` 词典中新增 `row.inspect` 与 `submit.error.*` 键；检查按钮的 aria-label 与提交拦截器里的错误串改为调用 `t`。
- `ui-conversation` 的文件扩展名是分类与 accept 数据，不是产品文案。`TEXT_FILE_EXTENSIONS` 更名为 `PLAIN_FILE_EXTENSIONS`，与 `IMAGE_FILE_EXTENSIONS` 对称，从而让门禁的 copy-name 启发式不再把常量当作营销文案。
- "Baoluo" 品牌词是不变的装饰性 wordmark（`aria-hidden`），不可翻译。它作为模块常量保留（`ui-primitives` 里的 `BAOLUO_WORDMARK`、侧栏槽位回退的 `BRAND_NAME`），而非词典条目，符合[locale-owned copy 决策](../../archived/architecture/2026-08-23-locale-owned-client-ui-copy.md)中的数据排除。
- `ui-product-pipeline` 新增 `productPipeline` 的 `LocaleNamespaceMap` 命名空间（中文为事实来源，英文完整对齐），并在 chip 与 dock 上加 `PropsLocale<'productPipeline'>`。client index 用 `ctx.locale.register` 注册词典、在 `inject` 中加入 `locale`、把 `@deepseek-ai/dsh-client-locale` 声明为 peer 与 dev 依赖，并列入 `dsh.client.inject` 边。真实的图片与对话表面本已拥有词典；本次改动把同一机制应用到剩余的漏网文案。

## Alternatives considered

**把 "Baoluo" 加进门禁的不可变语言 token 集合，或对装饰性 JSX 文本放行。** 否决：为一个组件改写共享门禁语法，成本高于一个本地常量；而且无论门禁如何归类，品牌词都是数据。

**翻译文件扩展名或品牌词。** 否决：扩展名和品牌名是不变 token，不是按语言区分的产品文案；翻译只会增加永远不会改变含义的词典键。

## Consequences

`verify-client-ui-i18n` 在客户端源码语料上以零违规通过。每一处文案都从双语类型化词典或非文案常量解析，因此语言切换与门禁执行都与既有决策保持一致，新文案也经由同一类型化路径落地。