# Agent Note：dewu-bridge 薄工具插件

Status: implemented

[English](2026-09-01-tool-dewu-bridge.md) | 中文

## 问题

得物以图搜图桥（`D:\hyk_sort\workspace\dewu-bridge`，一个经 `adb` 驱动 USB 连接手机的单文件 Python 命令行）此前只能在终端手跑。局域网网关在与手机同机的机器上按租户各起一个 Host 进程，任何工具封装都必须把所有调用方对一部物理设备串行化，而且手机流程可能被只有人能处理的风控页拦下。

## 决策

`packages/experimental/tool-dewu-bridge` 作为一个私有实验包注册唯一面向模型的工具 `dewu_image_search`。该工具是薄的 `ctx.subprocess` 消费者：在配置的 `bridgeRoot` 下执行 `python bridge.py search <img> --auto --json`，并把 bridge 的退出码契约映射为工具结果。不逆向得物 API，bridge.py 保持独立仓库，DSH 只当调用方。

并发与失败映射按所有权拆分。跨进程手机锁放在 bridge.py 里（手机是 bridge 的资源），把租户 Host 进程与终端手跑统一到一把锁文件下；工具把 bridge 退出码 3 视为以 `lockRetryMs` 重试、上限 `lockWaitMs`，之后给出明确的忙错误。退出码 2 原样透传 bridge 的中文原因并附拦截截图路径与人工处理提示——工具绝不绕过风控。机器可读性由 bridge.py `search`/`check` 的 `--json` 标志提供：stdout 只留一行 JSON、人读输出改道 stderr，而不是解析人读日志。

工具经 `node:fs/promises` 读写 `bridgeRoot`/`inboxDir`，这是对 `ctx.fs`（被钉在租户沙箱根内）的一次有意识旁路，仅限这两个配置声明的目录。图片挂载分三档（`auto`/`always`/`never`）：canonical value 携带已落库图片元数据，`render` 仅在当前路由声明图片输入或 `always` 强制时输出图片块，而 `presentResult` 始终从持久化的 `tool/result.meta` 在 UI 卡片上展示图片——模型可见与用户可见是两个独立决策。

## 后果

- 启用该工具的部署机器必须同时承载桥接仓库与手机；其他安装根本不组合该插件。
- 并发租户在 bridge 锁后排队；`lockWaitMs` 内的忙是等待，超过即明确失败，绝不静默丢弃，也绝不双人同时驱动手机。
- 风控页、选择器漂移与设备离线失败原样透传给模型并附拦截截图路径，由人清除，模型可解释为何停下。
- 图片挂载复用持久附件存储；准入被拒时降级为更少的图，而不是让文本结果失败。
- 对 `ctx.fs` 的 `node:fs/promises` 旁路仅被接受于两个配置目录之内；更宽的文件系统需求属于别的包。

## 备选方案

**把 bridge.py 暴露成 HTTP 服务。** bridge 是一把无状态的扳手而不是服务员；常驻服务增加生命周期与新的故障面，却省不掉任何串行化需求。

**把锁放在工具里。** 租户 Host 进程是彼此独立的 Node 进程，进程内互斥锁无法串行化它们；bridge.py 里的文件锁还能覆盖根本不走工具的终端手跑。

**把 bridge.py 搬进本仓库。** ADB 真机工具随得物 App 界面演进、在仓库外另行校准；搬进来会把 harness 发版与手机侧变更耦合。
