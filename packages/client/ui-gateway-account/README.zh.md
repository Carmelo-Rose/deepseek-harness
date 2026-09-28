---
description: "侧边栏底部的局域网网关账号入口：显示当前登录的人，给管理员提供管理台入口，并可退出登录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-gateway-account

[English](README.md) | 中文

## 概述

`dsh-client-ui-gateway-account` 把局域网网关的账号操作放进侧边栏底部「设置」的位置，取代过去网关代理往每个页面注入的悬浮按钮。它读取 `GET /__gw/whoami`，渲染一行带当前用户名字的入口；点开是一个菜单，含设置、管理台入口（仅管理员可见）和退出登录。它只用于网关租户，由 `gateway/tenant.cordis.patch.yml` 挂载。不经网关直接访问的后端没有 `/__gw/whoami`，这一行保持为普通的设置按钮。不发布运行时不变量配套包。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在经由局域网网关提供的 Web 组合中挂载这个 Client 插件。

### 何时选用

网关租户选用。单用户 Web 组合不要挂载：那里没有网关账号可显示。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-client-ui-gateway-account'
```

本包不声明配置字段。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

Client 入口占据 `settings.launcher`，替换普通的设置行；菜单里的「设置」通过该席位的 `openSettings` 打开设置面板。组件挂载时读取一次 `/__gw/whoami`；网关每次请求都从用户表和角色配置现算 `{ name, displayName, console }`，所以角色变更在下次加载页面时生效。触发按钮在宽栏和 56px 窄栏下都沿用「设置」触发行的尺寸。菜单是共享的 `Menu` 基础组件，portal 模式，向上展开。管理台一行跳转到 `/__gw/admin`；退出登录以顶层 POST 表单提交到网关只接受 POST 的 `/__gw/logout`。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-settings-general](../ui-settings-general/README.zh.md)——声明 `settings.launcher` 席位的设置外壳。
- [局域网网关路由](../../../gateway/src/server.ts)——`/__gw/whoami`、管理台与登录。

-----

<a id="model-experience"></a>
## 模型体验

### 账号入口

#### 模型看到什么

什么都看不到。这一行只改变浏览器界面。

#### Token 影响

每次请求零直接 token。

#### KV Cache 影响

无；UI 组合不改变请求前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **没有账号设置**——改密码、生成登录链接仍在管理台完成。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

该启动器占据 `settings.launcher` 席位，菜单通过 `openSettings` 打开设置；因此网关账号行用一个稳定的浏览器入口承载设置、管理台和退出登录。

</details>
