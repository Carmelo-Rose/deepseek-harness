---
description: "面向模型的 `dewu_image_search` 工具：通过外部 dewu-bridge 命令行（USB 连接的安卓手机 + adb）推商品图并返回得物以图搜图结果与截图，供选择或配置局域网部署的用户与维护者使用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-tool-dewu-bridge

[English](README.md) | 中文

面向模型的 `dewu_image_search` 工具驱动外部 dewu-bridge 命令行（`bridge.py`，一部经 USB/adb 连接的安卓手机）执行得物 App 的以图搜图，返回 Top5 与翻页后商品卡、结果截图和裁剪的商品图。厂商调用以 `ctx.subprocess` 子进程的形式直接写在本包的 `execute()` 内（独立的单一职责工具插件，不设 capability seam）。实验性且私有：它服务于桥接仓库与手机同机部署的局域网环境。

## 概述


把 `dewu_image_search` 工具交给模型：一次调用把一张查询图——显式的宿主路径，或会话中最近一张用户附件——经 `bridge.py search --auto --json` 推过去，等待得物结果网格出现，并把 Top5 与 Top 之后的卡片作为中文文本返回，同时把结果截图与商品裁切图作为持久附件返回。手机是每个租户 Host 进程共享的同一个物理资源，因此 `bridge.py` 持有一把跨进程锁：busy 退出会在 `lockWaitMs` 内重试，而风控、选择器失效或设备离线会带着原因与截图路径失败。只在同时托管桥接检查目录与 USB 手机的机器上挂载它。

## 目录

- [工具](#tool)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="tool"></a>
## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `dewu_image_search` | `imagePath`（可选，机器上的绝对路径）、`postCount`（可选整数覆盖） | 在 `bridgeRoot` 下执行 `python bridge.py search <img> --auto --json`。省略 `imagePath` 时先把会话里最近一张用户图落盘到 `inboxDir`。bridge 退出码 3（手机锁被占）在 `lockWaitMs` 内重试，退出码 2 映射为携带原因与拦截截图路径的工具错误，成功时返回该次 run 的商品卡数组和已落库的图片。 |

-----

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `bridgeRoot` | `D:\hyk_sort\workspace\dewu-bridge` | dewu-bridge 检出根目录；bridge.py 的子进程 cwd。 |
| `python` | `python` | Python 可执行文件（PATH 裸名或绝对路径），经 `ctx.subprocess.resolveExecutable` 解析。 |
| `inboxDir` | `<bridgeRoot>\out\inbox` | 会话附件查询图的落盘目录。 |
| `postCount` | `3` | 传给 bridge.py 的 `--post-count`；逐次调用的参数可覆盖。 |
| `waitTimeoutSec` | `35` | 传给 bridge.py 的 `--timeout`（秒）。 |
| `timeoutMs` | `240000` | 整次调用预算，挂到 `ToolDefinition.timeoutMs`。 |
| `lockWaitMs` | `180000` | 手机锁被他人持有时持续重试的总时长。 |
| `lockRetryMs` | `3000` | 手机锁重试间隔。 |
| `attachImages` | `auto` | `auto` 仅在当前路由声明图片输入时把图喂给模型；`always` 强制喂；`never` 完全不挂图。 |

`dewu_image_search` 可传 `serial` 绑定一台 adb 设备。省略则沿用 bridge.py 的「第一台在线设备」。带 `device_unavailable` 的退出码 3 不会当成锁占用去重试。

bridge.py 带 `PYTHONIOENCODING=utf-8` 与 `PYTHONUTF8=1` 启动，固定不可配置：收集到的流按 UTF-8 解码，而 CPython 子进程在管道里默认用宿主机 ANSI 代码页编码输出，会把 bridge 诊断信息里的每个非 ASCII 字符变成 U+FFFD，模型读到的已经不是原文。

```yaml
- id: tool-dewu-bridge
  name: '@deepseek-ai/dsh-experimental-tool-dewu-bridge'
  config:
    bridgeRoot: !!js process.env.DEWU_BRIDGE_ROOT || 'D:\\hyk_sort\\workspace\\dewu-bridge'
```

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到的内容

模型看到生成的 [`dewu_image_search` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-experimental-tool-dewu-bridge)。

#### Token 影响

工具已注册且未被限定范围时，每次请求产生固定的 schema 开销。

#### KV 缓存影响

schema 不变时前缀稳定。配置驱动的 `timeoutMs` 变更或插件生命周期可能从首个变化的 schema token 起使复用失效。

### 工具结果

#### 模型看到的内容

成功调用返回一段中文文本摘要（Top5 与翻页商品的 `rank. 标题 价格 销量` 行、run id、空结果说明），并在 `attachImages` 允许时跟随结果截图与商品图的图片块；纯文本模型收到同样摘要并指向工具卡片。持久化的 `tool/result.meta` 携带图片附件元数据，因此无论模型是否可见，UI 卡片始终显示图片。bridge 失败（带拦截截图的风控、选择器失效、设备离线、`lockWaitMs` 后锁仍未释放）返回 `Error: <消息>` 且 `isError`，会话模型可以解释并停下。abort 以工具错误呈现，不会被改写成厂商故障。

#### Token 影响

只有被保留的结果或错误会增加 token；在压缩前会被重新发送。

#### KV 缓存影响

仅追加；结果紧跟在可复用的请求前缀之后，不会使已有的 KV 缓存条目失效。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **按设备加锁，可选 serial** — bridge.py 按 adb serial 串行化调用方。同一 serial 的并发调用最多排队 `lockWaitMs`；`--serial` 不在线则立即失败（`device_unavailable`），不等锁。省略 `serial` 则用第一台在线设备。
- **风控人工介入** — 验证码与风控页按设计让 bridge 停下；工具回传原因与 `blocked.png` 路径，不做绕过。
- **选择器时效** — 得物 App 升级可能使 `selectors.json` 失效；工具透传 bridge 的校准提示（`bridge.py inspect`），不自动修复。
- **有意的沙箱旁路** — `bridgeRoot`/`inboxDir` 经 `node:fs/promises` 读写，因为 `ctx.fs` 被钉在租户沙箱根内；旁路仅限这两个配置声明的目录。
- **adb 守护进程有意绕开子进程接缝** — `warmUpAdbServer` 用 `node:child_process` 以 detached 方式启动 `adb start-server`，不走 `ctx.subprocess`。托管 spawn 通过一个 kill-on-close 的 Windows Job 持有目标，其 runner 要等 Job 清空才退出；在这种 Job 里 fork 出的机器级守护进程会把该 runner 钉住整个守护进程生命周期，而终止该句柄又会把守护进程从其余工人脚下杀掉。没走预热的调用方——守护进程未运行的主机上单发一次 `dewu_image_search`——仍会在 bridge.py 内部冷启动守护进程并留下那一个常驻 runner；把守护进程跟随宿主进程一起启动即可避免。
- **无 Chip/Dock UI、批量扫描与持久索引** — 留待后续阶段（`ui-dewu-bridge` 等）。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 — 点击展开</summary>

bridge 保持独立仓库：DSH 只以 `--auto --json` 调用 `bridge.py`，从不解析其人读输出。测试通过 `node` 执行一个 `.py` 名字的 JavaScript 替身，无需 Python 与手机即可复现退出码契约；端到端验证需要部署机器上的真机。

不发布运行时不变式伴生入口；该包只注册一个无状态工具，除工具 registry 自身的契约外，其唯一副作用是桥接子进程与由各自服务拥有的持久附件写入。

</details>
