---
description: "Web 输入框招聘匹配快捷模式按钮与带原文证据展开的交互式候选人排行榜卡片。"
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-recruitment

[English](README.md) | 中文

## 概述

向对话输入框添加「招聘匹配」模式按钮，并为 `recruitment_match`、`recruitment_report` 与 `recruitment_job` 工具结果提供交互式排行榜卡片。人事可一键填入录入岗位标尺、初筛简历或导出 Excel 引导词，拖入多格式简历文件后直接在卡片内按推荐分档筛选候选人，展开核对简历原文逐字引用与电话初筛追问建议。

## 目录

- [使用本包](#use-this-package)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Web 或桌面端插件页启用 [`@deepseek-ai/dsh-recruitment-bundle`](../recruitment-bundle/README.zh.md)；本浏览器端插件无独立配置字段。在输入框工具栏聚焦「招聘匹配」后会切换引导占位提示，提供初筛简历、录入岗位 JD 与导出 Excel 快捷模板，并拦截既无正文又无附件的空提交。已完成工具卡片从持久化的 `tool/result.meta` 读取 `recruitment` 元数据，支持按分档（`strong_match`、`potential`、`unchecked`、`mismatch`）过滤并展开原文引用与建议追问问题；旧格式或缺省元数据自动回退为纯文本展示。

-----

<a id="further-exploration"></a>
## 延伸阅读

[招聘匹配 Bundle](../recruitment-bundle/README.zh.md) · [招聘匹配服务](../recruitment/README.zh.md) · [招聘匹配工具](../tool-recruitment/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

间接影响：本包仅向输入框写入可编辑草稿，进入模型请求的用户消息与工具定义归对话输入与 `@deepseek-ai/dsh-tool-recruitment` 所有。

#### KV 缓存影响

在用户点击发送前无任何影响；在排行榜卡片上切换分档过滤或展开候选人原文证据不会发起模型请求，也不会改动会话前缀。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **卡片行数上限**——单次工具调用的 `tool/result.meta` 最多保留前 50 名候选人摘要以控制会话体积；更大批次可通过 `recruitment_report` 过滤查询或导出 `.xlsx` 查看全量人员。
- **草稿引导交互**——模板菜单仅向输入框写入可审阅的提示词前缀，不会从浏览器绕过对话直接调用宿主服务。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
