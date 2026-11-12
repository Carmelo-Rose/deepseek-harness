---
description: "通过经过认证的服务端路由，将托管 Web 用户输入的需求直接提交到项目 GitHub Issues。"
kind: "package-reference"
---

# ui-feature-request

[English](README.md) | 中文

## 概述

托管 Web 用户可在侧栏底部打开**提需求**，输入标题与描述，在服务端配置的仓库创建 Issue，并附上配置的标签（默认 `用户需求`）。服务端执行认证、来源校验、输入限制、共享提交限流与防重复。失败时保留草稿；写入结果不确定时，必须先检查 GitHub，再决定是否再次提交。只有显式启用且服务端凭据可用时，入口才会显示。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [Model Experience](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

Web 组合挂载本插件，但默认 `enabled: false`；Desktop 不挂载。部署前，服务管理员必须通过常规[凭据提供方](../../credentials/credentials/README.zh.md)选择已有授权凭据，配置引用名称及目标仓库，并应用显式的托管 Web 补丁。凭据只需要该仓库的 Issue 写入权限；本插件不创建凭据，也不扩大访问权限。浏览器不会收到凭据值或引用名称。配置的 `issueLabel` 必须预先存在于目标仓库；本插件不创建标签，也不会通过单独的 API 调用检查标签是否存在。

```yaml
- id: ui-feature-request
  config:
    enabled: true
    repository: Carmelo-Rose/deepseek-harness
    issueLabel: 用户需求
    credentialRef: GITHUB_FEATURE_REQUEST_TOKEN
    titleLimit: 200
    descriptionLimit: 10000
    timeoutMs: 15000
    rateWindowMs: 60000
    maxSubmissions: 3
    dedupeMs: 3600000
    maxRecords: 1000
```

通过 `dsh web --patch <path>` 传入补丁。保留部署现有的 Connection 认证和 `trustedHosts` 配置。未显式启用或无法解析凭据时，可用性路由返回 `enabled: false`，并拒绝新的写入。`repository` 默认为 `Carmelo-Rose/deepseek-harness`，接受 `owner/repository` 名称，不接受 URL 或浏览器覆盖。`issueLabel` 默认为 `用户需求`，允许 1–50 个 UTF-16 代码单元，不接受控制字符或首尾空白。仓库、标签或凭据引用名称无效时，配置校验失败。本次仓库改动不配置真实凭据，也不部署此功能。

用户输入的标题与描述将直接发送到项目 GitHub Issues，公开仓库内容对所有人可见；两个字段各自带有本地化的占位示例。不会自动附带任何内容：Session、日志、目录、身份或文件均不附带。功能不接受附件，也不增加审核步骤。折叠侧栏中仅显示图标的入口保留可访问名称和 Tooltip；共享 Modal 通过 portal 渲染到侧栏外，并在视口内滚动。关闭表单或改变侧栏宽度时保留页面内存中的草稿。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `false` | 显式启用托管 Web 入口 |
| `repository` | `Carmelo-Rose/deepseek-harness` | 服务端目标仓库 |
| `issueLabel` | `用户需求` | 目标仓库中已有的标签 |
| `credentialRef` | 无 | 已有服务端凭据引用 |

完整配置字段见[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-client-ui-feature-request)。

写入状态未知或请求冲突时，先核对项目 GitHub Issues，再勾选确认并点击**恢复编辑**。恢复操作保留原文并清除本次浏览器请求 id，不会自动提交或重试；只有明确新的需求才继续提交。完全相同内容的未知写入仍受服务端防重复保护。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

Host 通过 [Connection](../connection/README.zh.md) 注册 `/api/feature-requests/availability` 和 `/api/feature-requests/submit`。底层 HTTP 通道在路由分派前执行现有认证及 Host/Origin 校验。请求代表此部署的单一操作方，不推断多租户身份。浏览器 URL 相对于应用目录解析，支持代理挂载路径。

POST 只接受 `id`、`title` 和 `description`。拒绝空白字段、额外元数据、无效 UUID、标题换行、NUL、超过配置 UTF-16 长度的输入，以及超过 128 KiB 的请求体。每次操作重新解析凭据。只有 `{ title, body: description, labels: [issueLabel] }` 会发送到固定的 GitHub API 来源，目标仓库和标签完全取自服务端配置；拒绝重定向，不自动重试 GitHub 写入，不记录或返回凭据与上游错误正文。

新的提交共享整个部署的限流窗口。相同 id 或完全相同内容的进行中请求及已成功请求共享一个上游结果。复用已接受的 id 并更改内容时返回 `conflict`。成功结果按完全相同内容共享的窗口为 `dedupeMs`；成功请求 id 保留到插件卸载，即使内容共享窗口到期，同 id 重试也只读取原结果。已知拒绝允许在限流范围内重试。`maxRecords` 限制所有保留的 id，包含已成功请求；到达容量上限时拒绝新 id，不驱逐成功记录。结果不确定的写入在插件整个生命周期内保留占位，即使普通防重复保留期限已过也不释放。

只有收到 GitHub `201` 且 Issue 编号有效时，才显示成功和规范项目链接。已知拒绝时保留可编辑的内容。浏览器响应丢失时保留原内容与 id，只允许完全相同的恢复请求。超时、网络错误、GitHub `5xx`、重定向及无效成功响应都表示写入状态未知：UI 保留草稿，在明确核对前阻止再次提交，并提示用户检查 GitHub。浏览器断开连接后，上游操作仍继续完成，使后续相同请求可读取其结果；插件卸载时停止接受请求、中止活动写入，并等待结果收敛。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Connection](../connection/README.zh.md)：认证与来源检查。
- [Credentials](../../credentials/credentials/README.zh.md)：服务端凭据引用。
- [Web 组合](../../bundle/web-app/README.zh.md)：应用组合与补丁。

-----

<a id="model-experience"></a>
## Model Experience

无；本插件只将用户明确输入的产品需求提交到 GitHub，不注册面向模型的内容。

#### KV Cache effect

无；不贡献模型请求、工具、提示词或 Session 事件。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

此入口有以下部署和恢复限制。

- 限流和防重复状态保存在内存中，仅属于一个服务进程。此入口应运行单个实例；多个副本或重启不会共享记录。发生不确定写入后，管理员必须先核对目标 GitHub Issues，再重启。GitHub Issue 创建 API 和本插件均不提供跨进程或持久化的幂等保证。

- 成功 id 在本进程内不释放，达到 `maxRecords` 后，管理员须先核对目标 Issues，再规划停用或重启；重启会失去此前的幂等记录。

- 页面与插件保持活动时，草稿可跨表单关闭、失败及侧栏重新挂载保留；页面重载或插件替换会丢弃草稿。入口原先隐藏时，修改服务端配置或凭据状态后需要重新打开页面。打开可用表单时会重新检查可用性。真实 GitHub 写入需要另行授权的集成测试；回归 fixture（测试前置数据）只使用 mock 响应。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
