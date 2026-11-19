---
description: "面向模型的 `alibaba_catalog` 与 `dewu_sourcing_run` 工具：批量拿 1688 供应商目录去得物以图搜图筛款，并把得物上还没人卖的商品写成 CSV 报告，供选择或配置局域网部署的用户与维护者使用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-tool-dewu-sourcing

[English](README.md) | 中文

两个面向模型的工具用来从 1688 供应商目录和商品详情链接里筛出得物上还没人卖的款。`alibaba_catalog` 经外部 `catalog.mjs` 命令行读取工厂页或商品目录页，该命令行通过 CDP 附着到一台已被人工登录 1688 的 Chrome。`dewu_sourcing_run` 把混合来源作为一个 `ctx.jobs` 任务跑：解析商品 → 每个商品一次 `dewu-bridge` 以图搜图 → 每个商品一次 视觉判定 → 报告文件落盘。实验性且私有：它服务于同机承载两个桥接仓库、USB 手机与已登录浏览器的局域网部署。

## 概述

把两个外部 CLI 与一个视觉模型编排成一次筛选流程。不带 `category` 的 `alibaba_catalog` 返回该页的类目列表，便于模型询问要筛哪个类目；带上类目时返回采集到的报价及其已下载的主图路径。`dewu_sourcing_run` 随后严格逐个筛选这些报价，经得物桥接与视觉模型逐个判定：有排名说明该商品已在得物在售，`null` 说明这条报价合格，答不上来的记为失败而不是算作合格。报告在每条报价后重写，同一 URL 与类目重跑会从 `state.json` 续跑。只在同时托管两套桥接的机器上挂载它。

## 目录

- [工具](#tools)
- [配置](#config)
- [报告文件](#report-files)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="tools"></a>
## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `alibaba_catalog` | `url`（必填）、`category`（可选）、`limit`（可选整数） | 在 `aliBridgeRoot` 下执行 `node catalog.mjs categories\|list … --json --cdp <cdpEndpoint>`。不传 `category` 时返回品类行，结果文本会要求模型把清单交给用户而不要自己猜。传了 `category` 时返回从该次 run 的 `catalog.json` 读回的商品，含每个商品主图的绝对路径。同步返回。 |
| `dewu_sourcing_run` | `sources`（必填数组） | 启动一个 kind 为 `dewu-sourcing` 的后台 `ctx.jobs` 任务并立即返回 job id。目录来源携带 `url`、`category` 与可选的逐目录 `limit`；商品来源只携带详情 `url`，无需品类。规范化后的批次预计商品数不得超过 200。会话内收到完成通知后调一次 `job_output` 读结果。 |

-----

<a id="config"></a>
## 配置

网关模型策略可为每次筛款任务选择千问视觉判定模型；任务启动时固定该次模型和凭据。

| 键 | 默认值 | 含义 |
|---|---|---|
| `aliBridgeRoot` | `D:\hyk_sort\workspace\ali-bridge` | 存放 `catalog.mjs` 的 ali-bridge 检出根目录；也是该命令行的子进程 cwd。 |
| `node` | `node` | 跑 `catalog.mjs` 的 Node 可执行文件，经 `ctx.subprocess.resolveExecutable` 解析。 |
| `cdpEndpoint` | `http://127.0.0.1:9222` | 已人工登录的 Chrome 的 CDP 端点，以 `--cdp` 转发。 |
| `autoStartChrome` | `true` | CDP 不通时先拉起 `chromeStartCmd`（默认 `aliBridgeRoot/start-chrome-1688.cmd`）并等待，再跑 `catalog.mjs`。登录态仍靠 Chrome profile；验证码仍要人处理。 |
| `chromeStartCmd` | （空） | CDP Chrome 启动脚本的绝对路径；空则用 `aliBridgeRoot/start-chrome-1688.cmd`。 |
| `chromeStartTask` | （空） | 在已登录桌面上运行启动脚本的 Windows 计划任务（`/RU <用户> /IT`）。Host 跑在 session 0 时必须配：从那里直接拉起的 Chrome 桌面上看不见、没法登录，所以没配任务时 session 0 下不会自动拉起。 |
| `cdpReadyTimeoutMs` | `30000` | 自动拉起后等待 CDP 就绪的预算。 |
| `dewu` | （桥接包自身的默认值） | 逐个搜款时原样复用的 `dsh-experimental-tool-dewu-bridge` 配置：`bridgeRoot`、`python`、`waitTimeoutSec`、`lockWaitMs`、`lockRetryMs`。 |
| `devices` | `[]` | 并行筛款的 adb serial 列表，一部手机一个工人。空列表则单工人且不传 `--serial`（bridge.py 的第一台在线设备）。空白或重复项在加载时失败。 |
| `qualifiedRechecks` | `1` | 一个商品要记成 `无同款`，还需要多少台**其他**手机也没搜到同款。得物以图搜图每台手机、每次搜的结果都不一样，一次没搜到不能算数。上限是 `devices.length - 1`；只有一台手机时不复核。复核中任意一台命中就记 `有同款`；需要复核的手机都停了则记 `筛选异常`，下次重跑会重新筛。 |
| `judgeModel` | `deepseek-flash` | 判定同款的 视觉模型。 |
| `judgeApiKeyEnv` | `DEEPSEEK_API_KEY` | 存放 判定用 API key 的环境变量；未设置时整批在第一次搜款前就明确失败。 |
| `judgeBaseUrl` | `https://api.deepseek.com` | 兼容 OpenAI 的判定 base URL。 |
| `judgeTimeoutMs` | `30000` | 每次判定请求的预算。 |
| `judgeReasoningEffort` | （空） | 发给思考型判定模型的 `reasoning_effort`；空则不发。doubao-seed 不限思考时个别商品要 100 秒以上，`low` 几秒出结果、结论一致。 |
| `judgeAttempts` | `2` | 每个商品的判定总尝试次数；超时、网络错误、429、5xx 会重试。 |
| `defaultLimit` | `3` | 调用未传 `limit` 时每批筛的商品数。 |
| `searchGapMs` | `5000` | 两次搜款之间的基础间隔；实际按 ±40% 抖动。 |
| `catalogTimeoutMs` | `180000` | 单次 `catalog.mjs` 运行的整体预算。 |
| `timeoutMs` | `200000` | 挂到 `alibaba_catalog` 的 `ToolDefinition.timeoutMs` 整次调用预算。 |
| `reportRoot` | （Host 进程的工作目录） | 存放 `dewu-sourcing/<slug>` 报告目录树的位置。 |

```yaml
- id: tool-dewu-sourcing
  name: '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'
  config:
    aliBridgeRoot: !!js process.env.ALI_BRIDGE_ROOT || 'D:\\hyk_sort\\workspace\\ali-bridge'
    cdpEndpoint: !!js process.env.ALI_BRIDGE_CDP || 'http://127.0.0.1:9222'
    judgeApiKeyEnv: DEEPSEEK_API_KEY
    dewu:
      bridgeRoot: !!js process.env.DEWU_BRIDGE_ROOT || 'D:\\hyk_sort\\workspace\\dewu-bridge'
```

商品工作流配置通过逗号分隔的 \`DEWU_SERIALS\` 接受设备列表，每台手机分配一路工人，不设固定设备上限。通过 \`DEWU_QUALIFIED_RECHECKS\` 指定「无同款」需要多少台其他手机复核，实际次数最多为配置设备数减一。

如果外置桥接仍会从 1688 详情页选到页面素材，或识别不到得物 6.0.90 的新版搜图入口，可分别对 \`catalog.mjs\` 和 \`bridge.py\` 应用 [1688 详情页补丁](../../../examples/web-cordis/dewu-bridge-patches/1688-detail-original-image.patch)和[得物入口补丁](../../../examples/web-cordis/dewu-bridge-patches/dewu-6.0.90.patch)。先在对应桥接目录执行 \`git apply --check <patch>\`，通过后再应用。将 \`ALI_BRIDGE_ROOT\` 和 \`DEWU_BRIDGE_ROOT\` 指向修复后的测试副本。通过 \`DEWU_JUDGE_API_KEY_ENV\` 指定判定端点使用的现有凭据变量名。

-----

<a id="report-files"></a>
## 报告文件

一次运行写入 `<reportRoot>\dewu-sourcing\<slug>\`。单目录继续使用 URL 与品类推导 slug；混合来源或纯商品直链根据规范化后的有序来源生成稳定 slug，因此相同批次重跑会续写同一份报告。

| 文件 | 内容 |
|---|---|
| `report.csv` | 带 BOM 的 UTF-8、CRLF 换行，Excel 双击即可打开。列为 `序号,状态,offerId,标题,1688链接,主图文件,得物命中rank,得物命中标题,得物截图,备注`；状态取 `无同款` / `有同款` / `筛选异常`。 |
| `qualified.txt` | 每行一个无同款商品的 1688 链接，方便全选复制。 |
| `images\<offerId>.jpg` | 从目录 run 里拷出的 1688 主图。 |
| `dewu\<offerId>-result.png` | 从 bridge run 里拷出的得物结果页截图，供人工复核。 |
| `state.json` | 唯一权威来源：每个已完成商品及其结论。上面两个文件在每个商品之后从它重写，重跑会跳过已有结论的商品；`筛选异常` 的商品若再次出现在目录里会重新筛，并替换原来那一行。 |

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到的内容

模型看到生成的 [`alibaba_catalog` 与 `dewu_sourcing_run` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-experimental-tool-dewu-sourcing)。两段描述都写明了整批流程依赖的规则：把品类清单交给用户而不要自己猜；确认 job id 后就停下，不要 poll `job_output`。

#### Token 影响

两个工具已注册且未被限定范围时，每次请求产生固定的 schema 开销。

#### KV 缓存影响

schema 不变时前缀稳定。`defaultLimit` 与 `timeoutMs` 会出现在渲染后的 schema 文本里，改动任一项都会从首个变化的 schema token 起使复用失效。

### 工具结果

#### 模型看到的内容

`alibaba_catalog` 在品类模式下以中文文本返回品类行，并以「问用户要筛哪个品类」的明确指示结尾；在商品模式下逐行返回商品序号与 1688 链接。`dewu_sourcing_run` 只返回已启动的 job id 和等待完成通知的指示。整批跑完后经 `job_output` 到达模型的是一行统计——无同款/有同款/筛选异常数、本次列出与跳过的商品数、`report.csv` 的绝对路径——以及整批提前停止时说明风控原因的第二行，再加一份**无同款清单**：最多十个无同款商品，每款一对 markdown 主图（`![标题](主图绝对路径)`）与 `[标题](1688链接)`。Web 聊天里这些主图以长边不超过 160px 的缩略图展示，点击可放大。工具描述要求模型把这份清单原样写进回复，而不是改成只有标题、没有图和链接的表格。目录侧失败（带截图的风控、连不上浏览器、缺判定 key）以 `Error: <消息>` 与 `isError` 呈现，会话模型可以解释并停下。

#### Token 影响

只有被保留的结果或错误会增加 token；在压缩前会被重新发送。完整 CSV 从不进入上下文——模型只会看到统计行、路径，以及最多十组合格主图与链接。

#### KV 缓存影响

仅追加；结果紧跟在可复用的请求前缀之后，不会使已有的 KV 缓存条目失效。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **一部手机一个工人** — `devices` 为空时只有一路工人，用第一台在线手机。非空则每个 serial 一路工人，各自在两次搜款之间等待 `searchGapMs` ±40%。同款判定放在后台跑，手机不等视觉模型出结果就开始下一次搜款。判成无同款的商品会放回共享队列最前面，交给还没搜过它的手机复核（`qualifiedRechecks`）。多个目录经同一个 Chrome 顺序读取；商品直链通过一次带 JSON stdin 的 `catalog.mjs offers` 调用解析。
- **得物风控只停那一路** — 退出码 `2` 或 `device_unavailable` 的退出码 `3` 只让那部手机的工人退下，并把进行中的商品退回队列给其余手机。不处理验证码。1688 目录侧的 `2` 仍会使整批失败。人处理完被拦的手机后重跑同一条命令，已完成的商品会被跳过。
- **二元判定，失败不算合格** — 判定没有「存疑」档。请求失败、回复无法解析、或缺少 Top5 裁图，都把该商品记为 `失败`，因此存疑时它绝不会进 `qualified.txt`。
- **启发式页面解析** — 1688 改版频繁，`catalog.mjs` 靠文本与 URL 模式而不是写死选择器来定位目录链接、品类清单与商品卡。版面变化会以退出码 `2` 暴露，而不是静默产出错误的行。
- **有意的沙箱旁路** — 报告目录树与两个桥接目录树经 `node:fs/promises` 读写，因为 `ctx.fs` 被钉在租户沙箱根内；旁路仅限 `reportRoot`、`aliBridgeRoot` 与配置的 `dewu.bridgeRoot` 下的 run 目录。
- **adb 守护进程每轮都先预热，但从不归某一轮所有** — 不论 `devices` 取值，每轮开始都先调桥接包的 `warmUpAdbServer`。否则并行工人会争着冷启动守护进程；而单工人会在自己的 bridge.py 子进程内冷启动它，于是那个 kill-on-close Job 拥有了一个本该比所有搜款都活得久的守护进程，并让该子进程的 runner 一直活到守护进程退出为止。
- **无 UI 面板** — 进度只能通过 job 与报告文件观察；实时筛款面板留待后续。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 — 点击展开</summary>

两个命令行都保持独立目录树：本包只以 `--json` 调用它们，从不解析其人读输出，并且复用 `dsh-experimental-tool-dewu-bridge` 的 `runBridgeSearch`、`readManifest`、`parseBridgeJsonLine` 与 `BridgeCliError`，不重新实现退出码契约。`catalog.mjs offers --json --cdp <endpoint>` 必须从 stdin 接受 `{ "urls": [...] }`，并返回与 `list` 相同的 `run_id` / `out_dir` / `catalog` 字段。`bridge.py` 必须把 Top5 裁到 `top5/rank<N>.jpg` 并在 manifest 里写出这些裁图路径，因为判定比的是图而不是标题。测试为两个命令行各起一个 JavaScript 替身并打桩 `fetch` 顶掉判定端点，因此整个循环无需手机、浏览器与 key 即可复现；端到端验证需要部署机器。

不发布运行时不变式伴生入口；这些工具的副作用——两个外部 CLI 子进程、视觉 HTTP 判定，以及单次运行目录下的报告文件——各自由对应的服务或外部代码树拥有，工具与 job registry 自身的契约除外。

</details>
