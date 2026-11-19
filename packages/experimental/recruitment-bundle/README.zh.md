---
description: "通过一个可选实验 Bundle 一键启用结构化岗位标尺、原文证据核验简历匹配、候选人排行榜卡片与 Excel 导出。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-recruitment-bundle

[English](README.md) | 中文

## 概述

通过一个可开关的官方实验性 Bundle 提供面向人事部门的招聘匹配工作流。内置配置档案默认关闭「招聘匹配」；在 Web 或桌面端插件页启用后，会同时挂载宿主领域服务、三个正交模型工具，以及输入框快捷模式按钮和候选人排行榜卡片。

## 目录

- [使用本包](#use-this-package)
- [实现说明](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

打开插件 → 更多 → 实验性插件，启用「招聘匹配」。启用后该组合包会固定在插件主列表；关闭后退回二级列表并卸载对应工具与界面插槽。启用期间详情页按顺序展示三行可独立控制的组件：

| 行 | 包 | 贡献内容 |
|---|---|---|
| 招聘匹配服务 | [`recruitment`](../recruitment/README.zh.md) | `ctx.recruitment` 领域存储、多格式简历解析、原文引用核验、确定性算分与 `.xlsx` 导出 |
| 招聘匹配工具 | [`tool-recruitment`](../tool-recruitment/README.zh.md) | 注册在 `ctx.tools` 上的 `recruitment_job`、`recruitment_match` 与 `recruitment_report` |
| 招聘匹配界面 | [`ui-recruitment`](../ui-recruitment/README.zh.md) | 输入框快捷模式按钮与交互式候选人排行榜卡片 |

如需调整并发度、分档分数线或指定独立评分模型，可使用 [`apps/cli/config/examples/recruitment.cordis.yml`](../../../apps/cli/config/examples/recruitment.cordis.yml) 或在配置档案 `cordis.patch.yml` 中按 `id: recruitment` 与 `id: tool-recruitment` 覆盖。

-----

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>维护者详情——点击展开</summary>

`cordis.patch.yml` 以固定行 id 插入 `recruitment`、`tool-recruitment` 与 `ui-recruitment`，使插件管理器能够整体或逐行开关，且部署覆盖层无需重复声明包名即可覆盖配置。`src/index.ts` 不导出运行时值。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

[招聘匹配服务](../recruitment/README.zh.md) · [招聘匹配工具](../tool-recruitment/README.zh.md) · [招聘匹配界面](../ui-recruitment/README.zh.md) · [插件管理页](../../client/ui-plugin-manager/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

间接影响：通过子包注册的 `recruitment_job`、`recruitment_match`、`recruitment_report` 工具以及子包文档说明的辅助评分请求生效。

#### KV 缓存影响

启用本 Bundle 会在全局工具层注册三个工具定义，从下一次请求起更新工具声明前缀，此后工具定义保持稳定；详见 [`tool-recruitment`](../tool-recruitment/README.zh.md#model-experience)。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- 单独关闭 `recruitment` 服务行会同时挂起依赖 `ctx.recruitment` 的 `tool-recruitment`。
- 文档格式、工作区沙箱及卡片行数上限归各成员包所有：见[服务限制](../recruitment/README.zh.md#known-limitations-and-deferred-work)、[工具限制](../tool-recruitment/README.zh.md#known-limitations-and-deferred-work)与[界面限制](../ui-recruitment/README.zh.md#known-limitations-and-deferred-work)。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
