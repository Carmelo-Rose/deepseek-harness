# Agent Note: Gateway restart is announced to users as a planned update

Status: implemented

[English](2026-11-23-gateway-restart-announced-as-planned-update.md) | 中文

## 问题

网关重启时，所有浏览器 WebSocket 会同时断开。此前唯一的提示是侧边栏左下角一个很小的 "reconnecting" 小标签，且只在侧边栏展开时显示。计划内重启、网络断开和真正的故障共用同一段文案。用户分不清是更新还是故障，于是会在网关恢复期间刷新页面或重复发送消息。

## 决策

用大白话说：网关在宕机前先通知每个打开的浏览器，客户端显示一条横幅，告诉用户系统正在更新。没有提前通知的断开仍然按普通连接问题显示。

### 网关通知

网关向每个被代理的浏览器 socket 写入一个原始 RFC 6455 close frame，close code 为 1012（"Service Restart"），reason 为 `restarting`。写入前先 unpipe 上游，因此这个帧不会落在另一个帧的中间。

有三种触发方式：

- 管理控制台重启某个租户；
- 网关收到 `SIGINT` 或 `SIGTERM`，退出前延迟 250 ms；
- 新增管理端接口 `POST /__gw/admin/api/announce-restart`，仅管理员可调用，并且豁免 `If-Match`。Console 在停止或重启网关项目之前调用它。

网关项目通过 `taskkill /F /T` 停止，这种方式不会运行任何信号处理函数。因此通知必须在 kill 之前由 Console 发出。只有当至少有一个浏览器被通知时，Console 才等待 0.8 s。该调用是尽力而为，超时 3 s，并且永远不会阻塞重启。

### 客户端分类

`RemoteStreamCarrierError` 新增字段 `serviceRestart: boolean`，当 close code 为 1012 时为 `true`。常量 `REMOTE_STREAM_SERVICE_RESTART_CLOSE_CODE` 位于 `packages/api/gateway/src/stream-protocol.ts`。

`packages/client/connection` 中的 `ConnectionController` 通过属性名读取该字段，这属于 duck typing，因此连接包不需要从网关包做一次值导入。收到通知的断开会进入新的粘性 `ConnectionState` 值 `'restarting'`，该状态会一直保持，直到重试失败后最终回到 `connected`。

没有通知的断开仍然是 `connecting`。未经通知的故障绝不会被显示为更新。

### 横幅

`RestartBanner`（`packages/client/ui-settings-general/src/client/RestartBanner.tsx` 与 `RestartBanner.module.css`）注册在 `shell.overlay` 插槽中，因此即使侧边栏收起也会显示。它有三个阶段：

- `restarting`：旋转图标、"系统正在更新" 文案、底部闪烁线，并说明更新通常不到一分钟、无需刷新、已输入的内容会保留；
- `slow`：60 s 后横幅变为琥珀色，并显示一个重试按钮，点击后调用 `reconnect`；
- `recovered`：横幅变为绿色并保持 2 s，然后用 200 ms 淡出。

横幅带有 `role="status"`。在 `prefers-reduced-motion` 下会去掉动画。它的文案存在于全部 8 种语言中。`ChatFlow` 和 `DesktopUpdateIndicator` 把 `restarting` 视为连接异常。

### 发布形态

该功能需要两次发布。本仓库的 DSH runtime 包含客户端和网关包的改动。配套改动位于独立仓库 `baoluo-console`：`gateway/src/ws-close.ts`、`supervisor.ts`、`proxy.ts`、`admin-routes.ts`、`bin.ts`，以及 `console/app/routes/api.py`、`baoluo_routes.py`。它们通过新的网关 release 和 Console 重新部署上线。在两者都上线之前，不会发送 1012 帧，横幅也永远不会出现，用户看到的仍是旧的小标签。

## 考虑过的替代方案

**仅靠客户端启发式：断开就认为是更新。** 客户端无法区分重启和中断。这条规则会把真正的故障也标成更新，正是本改动要消除的混淆。

**用应用层的 "server restarting" 消息代替 close code。** 网关是原始字节管道，不理解应用协议，因此需要解析应用协议。自定义消息也不是标准信号。close code 1012 由 RFC 6455 定义，无需应用层解析。

**全屏阻塞式遮罩。** 它会阻塞不依赖服务器的页面。顶部横幅既能告知用户，又不剥夺用户的操作控制权。

**只做防抖，隐藏短暂断开。** 防抖无法区分计划内重启和短暂的网络抖动。有了通知，就能直接回答这个问题，因此防抖只保留为 60 s `slow` 阶段的兜底。

**倒计时或预计剩余时间。** 网关算不出真实的 ETA，因此横幅不显示任何数字。

## 后果

用户在计划内重启时看到一个有名称的、符合预期的状态，未通知的故障则保留原有标签。这项通知的代价是 Console 每次要多发一次管理接口调用，并且只在有浏览器被通知时多等 0.8 s。

跨包契约是属性名 `serviceRestart` 与 close code 1012。只改其中一个包里的任何一个，横幅就会在无提示的情况下消失，因为客户端会把它当作普通断开。之所以选择 duck typing 读取，是为了避免值导入，这种耦合是为此付出的代价。

已知缺口：

- 未实现输入框发送按钮的禁用提示。
- 横幅没有说明重启期间正在运行的任务会怎样。该行为未经验证。
- 未实现预先公告的维护计划。
- 在窄屏上，展开的侧边栏抽屉会遮住横幅的左半部分。
- 如果 close frame 将来损坏了流，浏览器会以 1002 关闭 socket，客户端回退为普通的 `connecting`。

## 验证

2026-11-23 的验证覆盖以下检查：

- 单元测试：`packages/client/connection/tests/connection-restart.client.spec.ts` 与 `packages/client/ui-settings-general/tests/restart-banner.client.spec.tsx`；
- 完整的 `pnpm run build:lib:client` 类型检查与打包；
- 真实浏览器测试：对一个会发送 1012 帧的替身网关运行。覆盖了横幅、60 s 的 `slow` 阶段、重试按钮、恢复、暗色模式检查，以及 375 px 宽度。未经通知的断开不显示横幅。

浏览器测试没有覆盖从 Console 发起的真实网关重启。

## 相关决策

[会话历史与 Remote 事件传输决策](../../archived/architecture/2026-08-18-session-history-and-event-transport.md)拥有 `ConnectionController` 的重试调度，以及只有 `RemoteStreamCarrierError` 才允许重试的规则。本说明在该重试路径之上增加了 `restarting` 状态和 `serviceRestart` 字段。

[Remote duplex stream 决策](../architecture/2026-09-19-remote-duplex-stream.zh.md)拥有载体丢失时 `RemoteStreamCarrierError` 的契约。本说明为该错误增加 `serviceRestart` 字段，但不改变其含义。
