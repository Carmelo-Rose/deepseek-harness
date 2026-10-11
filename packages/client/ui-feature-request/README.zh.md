---
description: "通过经过认证的服务端路由，将托管 Web 用户输入的需求直接提交到项目 GitHub Issues。"
kind: "client-plugin"
---

# ui-feature-request

[English](README.md) | 中文

## Summary

托管 Web 用户可在侧栏底部打开**提需求**，输入标题与描述，直接在 `Carmelo-Rose/deepseek-harness` 创建 Issue。服务端执行认证、来源校验、输入限制、共享提交限流与防重复。失败时保留草稿；写入结果不确定时，必须先检查 GitHub，再决定是否再次提交。只有显式启用且服务端凭据可用时，入口才会显示。

## 使用本包

Web 组合挂载本插件，但默认 `enabled: false`；Desktop 不挂载。部署前，服务管理员必须通过常规[凭据提供方](../../credentials/credentials/README.zh.md)选择已有授权凭据，配置引用名称，并应用显式的托管 Web 补丁。凭据只需要固定项目仓库的 Issue 写入权限；本插件不创建凭据，也不扩大访问权限。浏览器不会收到凭据值或引用名称。

```yaml
- id: ui-feature-request
  config:
    enabled: true
    repository: Carmelo-Rose/deepseek-harness
    credentialRef: GITHUB_FEATURE_REQUEST_TOKEN
    titleLimit: 200
    descriptionLimit: 10000
    timeoutMs: 15000
    rateWindowMs: 60000
    maxSubmissions: 3
    dedupeMs: 3600000
    maxRecords: 1000
```

通过 `dsh web --patch <path>` 传入补丁。保留部署现有的 Connection 认证和 `trustedHosts` 配置。未显式启用或无法解析凭据时，可用性路由返回 `enabled: false`，并拒绝新的写入。引用名称无效或指定其他仓库时，配置校验失败。本次仓库改动不配置真实凭据，也不部署此功能。

表单明确说明：用户输入的标题与描述将直接发送到项目 GitHub Issues，公开仓库内容对所有人可见。不会自动附带任何内容：Session、日志、目录、身份或文件均不附带。功能不接受附件，也不增加审核步骤。折叠侧栏中仅显示图标的入口保留可访问名称和 Tooltip；共享 Modal 通过 portal 渲染到侧栏外，并在视口内滚动。关闭表单或改变侧栏宽度时保留页面内存中的草稿。

## 提交与失败行为

Host 通过 [Connection](../connection/README.zh.md) 注册 `/api/feature-requests/availability` 和 `/api/feature-requests/submit`。底层 HTTP 通道在路由分派前执行现有认证及 Host/Origin 校验。请求代表此部署的单一操作方，不推断多租户身份。浏览器 URL 相对于应用目录解析，支持代理挂载路径。

POST 只接受 `id`、`title` 和 `description`。拒绝空白字段、额外元数据、无效 UUID、标题换行、NUL、超过配置 UTF-16 长度的输入，以及超过 128 KiB 的请求体。每次操作重新解析凭据。只有 `{ title, body: description }` 会发送到固定的 GitHub API 来源；拒绝重定向，不自动重试 GitHub 写入，不记录或返回凭据与上游错误正文。

新的提交共享整个部署的限流窗口。相同 id 或完全相同内容的进行中请求及已成功请求共享一个上游结果。复用已接受的 id 并更改内容时返回 `conflict`。已确认成功的结果保留 `dedupeMs`；已知拒绝允许在限流范围内重试。`maxRecords` 限制记住的 id 数量，到达容量上限时拒绝新请求。结果不确定的写入在插件整个生命周期内保留占位，即使普通防重复保留期限已过也不释放。

只有收到 GitHub `201` 且 Issue 编号有效时，才显示成功和规范项目链接。已知拒绝时保留可编辑的内容。浏览器响应丢失时保留原内容与 id，只允许完全相同的恢复请求。超时、网络错误、GitHub `5xx`、重定向及无效成功响应都表示写入状态未知：UI 保留草稿、阻止再次提交，并提示用户检查 GitHub。浏览器断开连接后，上游操作仍继续完成，使后续相同请求可读取其结果；插件卸载时停止接受请求、中止活动写入，并等待结果收敛。

## Model Experience

无；本插件只将用户明确输入的产品需求提交到 GitHub，不注册面向模型的内容。

#### KV Cache effect

无；不贡献模型请求、工具、提示词或 Session 事件。

## 已知限制与延后工作

限流和防重复状态保存在内存中，仅属于一个服务进程。此入口应运行单个实例；多个副本或重启不会共享记录。发生不确定写入后，管理员必须先核对目标 GitHub Issues，再重启。GitHub Issue 创建 API 和本插件均不提供跨进程或持久化的幂等保证。

页面与插件保持活动时，草稿可跨表单关闭、失败及侧栏重新挂载保留；页面重载或插件替换会丢弃草稿。入口原先隐藏时，修改服务端配置或凭据状态后需要重新打开页面。打开可用表单时会重新检查可用性。真实 GitHub 写入需要另行授权的集成测试；回归 fixture（测试前置数据）只使用 mock 响应。
