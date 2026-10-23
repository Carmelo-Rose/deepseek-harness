# Agent Note: 商品检测共用一个淘宝浏览器

Status: implemented

[English](2026-10-23-product-compliance-shared-taobao-browser.md) | 中文

## 问题

商品违禁检测的第一版给每个租户各开一个持久化 Chrome 配置目录（`browserProfileDir`）。每个租户第一次检测前都要扫一次淘宝二维码，登录过期后还要再扫。这个账号只读取公开的商品页，所以按租户隔离并没有换来任何保护，只增加了扫码的负担。同一版本还同时开放了三个入口（淘宝链接、上传文件、共享盘文件夹），而其中没有一个先完整跑通过。

## 决策

- **每台服务器只有一个已登录的 Chrome。** Host 所在机器上只运行一个 Chrome，使用 `--remote-debugging-port=9333`，只绑定 `127.0.0.1`，并有独立的用户数据目录。在 AILAB 服务机上，它由登录时启动的计划任务 `dsh-taobao-chrome` 拉起，窗口留在桌面上，任何人在屏幕前都能扫码。
- **Host 通过 CDP 连接。** `browserCdpUrl`（示例 overlay 中为 `PRODUCT_COMPLIANCE_BROWSER_CDP_URL`）把采集器指向这个 Chrome，配置只接受回环地址上的 `http` 或 `ws` URL。`TaobaoCollector.connectShared` 使用 `connectOverCDP` 和浏览器的默认 context。每次检测打开自己的标签页，只对这个页面设置路由、WebSocket 拦截和弹窗处理，并且只关闭自己打开的标签页。停止时只断开连接而不关闭 Chrome，退出登录时清除 cookie 而不是删除配置目录。没有配置共享 Chrome 时，仍以 `browserProfileDir` 作为后备。
- **检测前先确认登录。** 录入弹窗先读取 `account`，只有已登录时“开始检测”才可点。登录使用独立的租约（`loginOpen`、`loginFrame`、`loginInput`、`loginClose`），不绑定任何报告，二维码直接显示在弹窗里。
- **本次 Beta 只开放链接。** `IntakePanel` 接受可选的 `sources` 属性，默认为 `['links']`。上传和共享盘面板保留在代码和测试中，以后启用只需改这个属性，因为它们产出的报告相同。

## 考虑过的替代方案

- **每个租户一个持久化配置目录。** 落选：每个租户都要重复扫码，而页面是公开的，分开登录并不保护任何东西。
- **每次检测启动一个全新的浏览器。** 落选：它一开始就是未登录状态，淘宝会给匿名会话弹登录墙或验证码。
- **现在就开放全部三个入口。** 推迟：链接入口必须先完整跑通，另外两个入口只改变素材的获取方式。

## 后果

- 一个账号就是单点故障。账号掉线后，所有租户都会看到登录提示，直到有人在弹窗里或服务机屏幕上重新扫码。
- 所有租户的检测共用一个 Chrome 进程。每次检测各占一个标签页，现有的进程内控制租约仍会让页面跳转逐个进行。
- AILAB 服务机上的 Clash 运行在 TUN fake-ip 模式，会把所有域名解析到 `198.18.0.0/15`，因此固定的公网地址检查会拦掉全部淘宝流量。`browserAllowFakeIp`（`PRODUCT_COMPLIANCE_ALLOW_FAKE_IP=1`）只对允许的淘宝和阿里域名放行这一网段，默认关闭。
- 同一部署用 DeepSeek 做综合判断，必须开启 `visionDisableThinking`；否则思考会用光输出额度，判断结果为空。
- 浏览器在哪里运行不影响[检查表报告](../feature/2026-10-22-product-inspection-checklist-report.zh.md)。
