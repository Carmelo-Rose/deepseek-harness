---
description: "侧边栏设置席位里的局域网网关账号入口：用首字母头像显示当前登录的人，打开设置，给管理员管理台入口，并可退出登录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-gateway-account

[English](README.md) | 中文

## 概述

`dsh-client-ui-gateway-account` 把局域网网关的账号操作放进侧边栏的设置席位，取代那里原本的「设置」触发按钮，不再依赖网关代理往每个页面注入的悬浮按钮。它读取 `GET /__gw/whoami`，用首字母头像和名字显示当前登录的人；菜单里是设置、管理台（仅管理员可见）和退出登录。网关租户通过 `gateway/tenant.cordis.patch.yml` 挂载它。网关尚未应答，或后端根本没有网关、`GET /__gw/whoami` 不存在时，渲染的就是原本那个「设置」按钮。不发布运行时不变量配套包。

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

Client 入口把一个本地化组件注入 `settings.launcher`，这个席位由设置外壳声明。占住它之后，外壳自己的「设置」触发按钮被取代，底部只剩一个入口。该注册使用 priority -10，压过同一格里 `ui-settings-account` 无优先级的注册；因此网关租户只有一个入口，而没有本包的组合仍然用内置的那个。组件挂载时读取一次 `/__gw/whoami`；网关每次请求都从用户表和角色配置现算 `{ name, displayName, console }`，所以角色变更在下次加载页面时生效；没有网关的后端不存在这个路由，组件就停在「设置」按钮上。触发行显示名字首字母的头像，底色由登录名决定，宽栏里再加名字和管理员标记；56px 窄栏只留头像。菜单是共享的 `Menu` 基础组件，portal 模式，向上展开，含设置、跳转到 `/__gw/admin` 的管理台一行，以及退出登录——后者以顶层 POST 表单提交到网关只接受 POST 的 `/__gw/logout`。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-settings](../ui-settings/README.zh.md)——`settings.launcher` 席位契约的所有者。
- [ui-settings-general](../ui-settings-general/README.zh.md)——渲染该席位并保留「设置」回退按钮的外壳。
- [局域网网关路由](../../../gateway/src/server.ts)——`/__gw/whoami`、管理台与登录。

-----

<a id="model-experience"></a>
## 模型体验

### 账号入口

#### 模型看到什么

什么都看不到。`GET /__gw/whoami` 和 `POST /__gw/logout` 表单都留在浏览器里，也没有 Session 事件承载账号。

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

无。

</details>
