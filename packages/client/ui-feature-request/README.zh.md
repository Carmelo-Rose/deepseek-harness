---
description: "侧边栏底部的小入口：主机路由已配置时，提交标题、描述和可选截图。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-feature-request

[English](README.md) | 中文

## 概述

`dsh-client-ui-feature-request` 在左侧边栏底部放一个小的「提需求」入口。表单只要标题、描述和可选截图。它的[主机路由](../../host/feature-request/README.zh.md)报告已配置令牌之前，这个入口不会挂载。成功后表单换成一句话，不显示 Issue 链接或编号。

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

在 Web 组合里把这个 Client 插件与 [`dsh-host-feature-request`](../../host/feature-request/README.zh.md) 并排挂载。

### 何时选用

已登录成员需要看到这个入口时选用。部署不收集需求时不要挂载：主机路由未配置时，入口什么都不渲染。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-client-ui-feature-request'
```

本包不声明配置字段。仓库、令牌变量、标签，以及入口是否启用，都由主机包拥有。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

浏览器入口在 `sidebar.footer.action` 上以 order 100 注册一个本地化组件，因此它和其他底部动作排在一起，并位于「设置」之上。挂载时读取 `api/feature-request`。除了 `{ available: true }` 以外的应答，包括路由不存在，都让入口保持未挂载。宽栏显示图标和文字。窄栏显示图标和提示。提交失败时，对话框保留已填的标题、描述和文件；提交成功时，换成一句话。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [dsh-host-feature-request](../../host/feature-request/README.zh.md)——负责创建 Issue，并决定这个入口是否渲染的路由。
- [ui-sidebar](../ui-sidebar/README.zh.md)——`sidebar.footer.action` 席位的所有者。
- [Client 包地图](../README.zh.md)——本包所属的浏览器半侧。

-----

<a id="model-experience"></a>
## 模型体验

### 需求入口

#### 模型看到什么

什么都看不到。`GET api/feature-request`、`POST api/feature-request` 和 `GET /__gw/whoami` 都留在浏览器里，也没有 Session 事件承载这张表单。

#### Token 影响

每次请求零直接 token。

#### KV Cache 影响

无。UI 组合不改变请求前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **未配置时隐藏。** 只有 `GET api/feature-request` 应答 `{ available: true }` 之后，入口才会挂载。
- **成功时只有一句话。** 表单显示这句话，不显示 Issue 链接或编号。
- **截图只有三种图片。** 文件控件接受 png、jpeg 和 webp。尺寸检查和上传由主机路由拥有。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
