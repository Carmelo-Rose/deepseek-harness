---
description: "主机路由：部署启用它并把令牌放进环境变量之后，把侧边栏里提交的需求记成一条 GitHub Issue。"
kind: "package-reference"
---

# @deepseek-ai/dsh-host-feature-request

[English](README.md) | 中文

## 概述

部署打开这条路由并设置令牌之后，`dsh-host-feature-request` 把侧边栏里提交的需求记成一条 GitHub Issue。两项都齐了，入口才会出现。把它和[浏览器配套包](../../client/ui-feature-request/README.zh.md)一起挂载。提交成功时应答只有 `{ ok: true }`。令牌是配置所点名的环境变量的值，这个值不进入仓库。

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

把这个插件挂进已经带有 `webServer` 和 `connection` 的 Web 组合，并与 [`dsh-client-ui-feature-request`](../../client/ui-feature-request/README.zh.md) 并排。

### 何时选用

已登录成员需要把一段短需求记成 GitHub Issue 时选用。不收集需求的组合不要挂载。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-host-feature-request'
  config:
    enabled: true
    repository: Carmelo-Rose/deepseek-harness
    tokenEnv: DSH_FEATURE_REQUEST_GITHUB_TOKEN
    label: 用户需求
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `false` | 为 false 时，路由报告入口隐藏并拒绝提交。 |
| `repository` | `Carmelo-Rose/deepseek-harness` | 接收 Issue 的 `owner/repo`。 |
| `tokenEnv` | `DSH_FEATURE_REQUEST_GITHUB_TOKEN` | 环境变量名。该变量的值是 GitHub 令牌。 |
| `label` | `用户需求` | 每条 Issue 使用的标签。仓库里还没有这个标签时，路由会创建它。 |

把 `enabled` 设为 true，并导出 `tokenEnv` 所点名的变量，入口才会出现。随仓库发布的 Web patch 把 `enabled` 留为 false。生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-host-feature-request)是所有可接受字段的详尽来源。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

`GET` 与 `POST /api/feature-request` 共用一条精确路由。connection 栅栏先于其他工作运行，拒绝时以空正文应答 401 或 403。只有 `enabled` 为 true 且所点名的变量持有非空令牌时，`GET` 才应答 `{ available: true }`。`POST` 检查 JSON 正文，把标题收成一行，并在魔术字节相符时接受可选的 png、jpeg 或 webp 截图。截图先上传到 `uploads.github.com`，再创建 Issue；上传失败则不创建 Issue。Issue 创建在 `api.github.com`，并带上配置的标签。若 422 点名了 `labels` 字段，路由会创建该标签并重试一次 Issue。运维日志记下 Issue 编号。HTTP 成功正文是 `{ ok: true }`。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [dsh-client-ui-feature-request](../../client/ui-feature-request/README.zh.md)——调用这条路由的侧边栏入口。
- [dsh-host-webserver](../webserver/README.zh.md)——承载该端点的路由注册表。
- [ui-sidebar](../../client/ui-sidebar/README.zh.md)——浏览器入口所占据的底部席位。
- [Host 包地图](../README.zh.md)——本包所属的 GUI 主机家族。

-----

<a id="model-experience"></a>
## 模型体验

### 需求路由

#### 模型看到什么

什么都看不到。`GET /api/feature-request` 和 `POST /api/feature-request` 都留在浏览器里，也没有 Session 事件承载这次请求。

#### Token 影响

每次请求零直接 token。

#### KV Cache 影响

无。UI 组合不改变请求前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **只支持 github.com。** 路由调用 `api.github.com` 和 `uploads.github.com`。不寻址 GitHub Enterprise Server。
- **截图需要仓库写权限。** 只提交文字时，Issues 写权限即可。上传截图走 user-attachments API，需要仓库写权限。上传失败则不创建 Issue。
- **提交人名字来自浏览器。** connection 栅栏接受这次浏览器访问之后，路由记下页面从 `GET /__gw/whoami` 读到的名字。主机进程没有另一条受信任的成员请求头。
- **成功时不展示 Issue。** HTTP 正文是 `{ ok: true }`。运维日志记下 Issue 编号。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
