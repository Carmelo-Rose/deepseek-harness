---
description: "Web 输入框的内置常用提示词：斜杠菜单分组，以及空白会话上的四张欢迎卡片。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-prompt-library

[English](README.md) | 中文

## 概述

提示词库把一条内置提示词写入尚未发送的输入框。空白会话在输入框下方显示四张卡片，每个类别一张，由会话 id 决定具体条目。输入 `/` 会按类别列出同一目录。选中一行，或输入完整词条后按空格，会用提示词替换斜杠词条，并选中第一个 `[...]` 占位。点击卡片会以同样方式替换整段草稿。草稿一旦非空，卡片就隐藏；用户发送后，卡片随空白会话首页一起离开。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把本插件和 `ui-conversation`、`ui-input-trigger` 一起挂进 Web profile。随附的 Web profile 已经挂载。目录是中文产品文案，分为写作、电商运营、数据分析、通用四类。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

目录在 `src/builtins.ts`。斜杠来源名是 `prompts`，排在指令之后。欢迎卡片填入列表 slot `conversation.hero.suggestions`；对话正文只在空白会话首页、且已有会话时渲染它。两条路径都写输入框：斜杠选中返回插入文本以及文本内部的选区，卡片则调用 `setDraft` 再调用 `selectSpan`。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

这两页分别拥有本插件填入的输入框 slot 和斜杠菜单。

- [ui-conversation](../ui-conversation/README.zh.md) — 声明 `conversation.hero.suggestions`，并拥有输入框。
- [ui-input-trigger](../ui-input-trigger/README.zh.md) — 本来源加入的斜杠菜单。

-----

<a id="model-experience"></a>
## 模型体验

间接地，通过用户稍后作为普通消息发送的输入框草稿。

#### KV Cache effect

用户发送之前没有影响。发出的提示词是普通用户消息的 token；浏览菜单或卡片不会增加 token。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **中文目录** — 提示词标题和正文保持中文。本地化文案只翻译类别名称。
- **不能另存** — 菜单和卡片只显示内置目录。用户不能在这里保存、重命名或删除自己的提示词。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
