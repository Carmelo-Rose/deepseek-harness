---
description: "面向模型的 `luopan_runs` / `luopan_events` / `luopan_board` / `luopan_product` 工具：只读查询外部 luopan 采集器的 `compass.db`（抖音罗盘榜单监控），在对话卡片上带相邻轮次名次与商品图，供选择或配置承载该采集器的部署的用户与维护者使用。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-tool-luopan

[English](README.md) | 中文

四个面向模型的工具把 luopan 采集器的 SQLite 库变成对话里的看板：`luopan_runs` 列出采集轮次，`luopan_events` 按采集器企微推送的口径渲染某一轮的新进榜与排名上升，`luopan_board` 读取某一轮榜单的任意名次段——整榜、固定名次窗口或榜尾——，`luopan_product` 跟踪单个商品跨轮次的排名走势。数据库经 `node:sqlite` 以 `readOnly` 方式直接打开——写入全部归 luopan Python 项目（Playwright + 抖音罗盘）所有，本包从不发出任何 DDL 或 DML。实验性且私有：它服务于磁盘上同时存有采集器检出目录的那台部署机器。

## 概述


把老看板给不出的罗盘读数交给模型。`luopan_events` 按 `scope_key` 前缀读取某一轮的 `ranking_event` 行，可用类目子串或事件类型收窄，并渲染成中文看板文本，分组顺序与 `notify/templates.py` 完全一致。`luopan_board` 返回任意名次段，并为每行标注上一轮名次。对话卡片会下载靠前商品的主图，除非 `attachImages` 为 `never`；`withImages` 才是把那些图也喂给模型的额外开关。`luopan_product` 跨轮次追踪单个商品的排名走势，代价是一次有意为之的全表扫描。只在承载采集器 `compass.db` 的机器上挂载它。

## 目录

- [工具](#tools)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="tools"></a>
## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `luopan_runs` | `scopePrefix`（可选的 `scope_key` 前缀）、`limit`（可选轮次数） | 按 `(run_id, scope_key)` 分组读取 `ranking_event`，在 JS 侧折叠成每轮一行，返回最新若干轮的北京时间标签、异动条数与覆盖的榜单。 |
| `luopan_events` | `runId`（可选，缺省为该前缀下最新一轮）、`scopePrefix`、`category`（对四列类目名做子串匹配）、`eventType`（`RANK_UP_150` / `RANK_UP_100` / `RANK_UP_50` / `NEW_ENTRY`）、`limit`、`withImages`（默认关闭） | 按升幅从大到小读取某一轮的异动，另外统计同一筛选下该轮的总条数以生成截断提示；除非 `attachImages` 为 `never`，会把靠前商品主图下载到对话卡片；`withImages` 才是把那些图也喂给模型的额外开关。 |
| `luopan_board` | `runId`（可选，缺省为该前缀下最新捕获过榜单的快照轮）、`scopePrefix`、`category`（对 `scope_key` 及四列类目名做子串匹配）、`tail`、`rankFrom`、`rankTo`（`tail` 与 `rankFrom`/`rankTo` 互斥）、`limit`、`withImages`（默认关闭） | 按 scope 前缀读取一轮中每个榜单的 `products_snapshot` 行，返回各自请求的名次段——整榜、固定名次窗口或按名次顺序取末尾几行——每段抬头给出该榜本轮的真实名次数与最高名次（榜单有 130–200 个名次且名次段不一定连续，所以榜尾按行读取而非算术推算）。行内带标题、店铺、价格区间与支付金额、点击、商品卡订单数，以及上一轮名次和带符号升幅（`#10 ← #200 ↑190`）；榜单读取走 `(run_id, scope_key)` 索引。 |
| `luopan_product` | `productId`（精确）或 `title`（模糊）、`limit`（模糊匹配可解析到的商品数） | 扫描 `products_snapshot` 取该商品的 `(run_id, scope_key, rank)` 观测，保留最新的 `productPoints` 条，返回走势与该商品触发过的全部异动事件。 |

排名是名次：数字越小越好，`rankDelta = rankPrevious - rankCurrent`，为正表示排名上升——与采集器 `monitor/diff.py` 写入时的口径一致。

-----

四个工具都接受可选 `reportId`，指向调用 Agent 所在任务中已发布的报告卡。指定后，异动读取固化批次，轮次和榜单快照限定在报告记录的轮次内，商品历史截止于报告最新轮次。未知报告和报告外轮次会被拒绝；不指定时保留普通的最新轮次查询行为。所有工具（包括按商品 ID 和标题查询）都在 SQL 读取时受 `allowedScopePrefixes` 限制，默认 `['video']`，空列表拒绝访问；显式 `scopePrefix` 只能收窄授权范围。按报告查询需要 [luopan-report](../luopan-report/README.zh.md) 提供 `luopanReportAccess`；`./db` 导出为该提供方提供只读查询，其中包括 `selectReportRecommendations` 和 `listPublishedReportBatches`，用来按一个已发布批次的名次轨迹打分。

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `dbPath` | `D:\workspace\claude\code\luopan\data\compass.db` | 采集器 `compass.db` 的绝对路径。 |
| `defaultScopePrefix` | `video` | 调用未指定时使用的 `scope_key` 前缀；`video` 排除已退役的 `card_order_*` 榜单。 |
| `runsLimit` | `10` | 调用未给 limit 时 `luopan_runs` 返回的轮次数。 |
| `eventsLimit` | `50` | 调用未给 limit 时 `luopan_events` 返回的异动条数。 |
| `boardLimit` | `30` | 调用未给 limit 时 `luopan_board` 返回的榜单行数。 |
| `productLimit` | `5` | 调用未给 limit 时 `luopan_product` 从标题模糊匹配解析的商品数。 |
| `productPoints` | `60` | 每个商品保留的排名观测数；保留最新的若干条。 |
| `maxImages` | `24` | 单次异动或榜单调用最多往对话卡片挂几张商品图。 |
| `maxImageBytes` | `2097152` | 单张商品图的字节上限，下载前先读 CDN URL 尾部 `_sx_<bytes>` 判定。 |
| `imageTimeoutMs` | `15000` | 单张图片的下载超时。 |
| `attachImages` | `auto` | 除非为 `never`，卡片都会下载。`auto` 在 `withImages` 打开且路由声明图片输入时也喂给模型；`always` 在 `withImages` 打开时喂给模型；`never` 连下载都跳过。 |
| `busyTimeoutMs` | `10000` | 单条语句等待采集器写锁的毫秒数。 |

```yaml
- id: tool-luopan
  name: '@deepseek-ai/dsh-experimental-tool-luopan'
  config:
    dbPath: !!js process.env.LUOPAN_DB_PATH || 'D:\\workspace\\claude\\code\\luopan\\data\\compass.db'
```

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到的内容

模型看到生成的 [`luopan_runs`、`luopan_events`、`luopan_board` 与 `luopan_product` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-experimental-tool-luopan)。

#### Token 影响

四个工具已注册且未被限定范围时，每次请求产生固定的 schema 开销。

#### KV 缓存影响

schema 不变时前缀稳定。配置驱动的枚举或描述变更以及插件生命周期可能从首个变化的 schema token 起使复用失效。

### 工具结果

#### 模型看到的内容

`luopan_runs` 返回带编号的中文轮次列表，每行给出北京时间标签、异动条数、最多五个榜单名（随后是总数），以及可直接传回 `luopan_events` 的原始 `run_id`。`luopan_events` 返回看板抬头（轮次标签、生效的筛选、总条数与本次返回条数），随后是固定顺序的推送模板分组，每个商品一行编号，带名次子句（`#10 ← #200 ↑190`、`#199 ← — 新进` 或 `#80 ← #80 —`）、类目、店铺、支付金额段、价格与商品链接；未知事件类型落入末尾的 `❓ 其他事件类型` 分组而不是被丢弃。`luopan_board` 每个命中的榜单一段：抬头给出 scope key 与该榜本轮的真实名次数、最高名次（名次数与最高名次打头，因为榜单不一定是 200 名、名次也不一定连续，榜尾没法自己推算），随后是请求的名次段，按名次排列，每行带同样的名次子句、标题、类目、店铺、价格区间、支付金额、点击与商品卡订单数及商品链接；结尾一行报告该段共多少行、本次省略了几行。`luopan_product` 每个解析出的商品一段：先是从旧到新的排名观测 `标签 scope_key #名次`，快照行带有的业务带会追加在后面，再是它触发过的异动事件。除非 `attachImages` 为 `never`，对话卡片会下载靠前商品主图；末尾一行说明有几张图、分别对应哪些商品，图片块只在 `withImages` 打开且 `attachImages` 允许时紧随其后。空结果集返回一句明确的「没有匹配」而不是空列表；参数或轮次解析失败（`productId` 与 `title` 同时给出、limit 越界、该前缀下没有任何轮次）返回 `Error: <消息>` 且 `isError`，模型可据此自行纠正。持久化的 `tool/result.meta` 携带 `list` 与 `images`，因此专用 Web 卡片能在回放时重建行列表。

#### Token 影响

只有被保留的结果或错误会增加 token；在压缩前会被重新发送。`withImages` 默认关闭，因为一张挂上的图远比它所配的那一行文本更耗上下文。

#### KV 缓存影响

仅追加；结果紧跟在可复用的请求前缀之后，不会使已有的 KV 缓存条目失效。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **只读是结构性的，采集器是另一个项目** — 连接为 `readOnly`，因此采集、比对、调度与企微推送全部留在 luopan Python 项目里。本包不会启动 Playwright，也不碰采集器独占的 Chrome profile。
- **`busyTimeoutMs` 是锁等待，不是查询超时** — `node:sqlite` 是同步 API 且不暴露 `interrupt()`，唯一可用的预算是 `DatabaseSync` 的 `timeout`，它限定一条语句等待采集器写锁的时长。长扫描无法中途取消。
- **按商品的查询是全表扫描** — `products_snapshot` 只有 `(run_id, scope_key)` 索引，因此一次 `luopan_product` 在生产库上约需一秒。只读连接也建不了能修好它的那个索引。
- **`luopan_runs` 报的是事件数，不是去重商品数** — 轮次摘要折叠自一次 `(run_id, scope_key)` 分组，同一次分组拿不到跨榜单去重的商品数；为一个事件行本已近似给出的数字再加一次全表扫描并不划算。
- **不支持任意两轮对比** — 异动行已经带采集器算出的相邻轮次升幅，`luopan_board` 会 join 同一 `scope_key` 下最新的更早 `products_snapshot`。比较任意两轮仍得从快照重算，留待 `luopan_compare` 工具。
- **图片要么原图要么跳过** — CDN 拒绝 `~tplv-*` 缩放模板、忽略 `?x-oss-process`，拿不到缩略图；预算的做法是读 URL 自称的体积、跳过超过 `maxImageBytes` 的图，而没有该后缀的 URL 只能下载后再判定。
- **有意的沙箱旁路** — `dbPath` 经 `node:sqlite` 打开，因为 `ctx.fs` 被钉在租户沙箱根内而采集器检出目录在其之外；旁路仅限这一个配置声明的文件，且以只读方式打开。
- **无推送、无 ingress** — 看板只拉不推：问了才查。让采集器主动开会话的 webhook adapter 仍留待后续。Web 列表卡片在 `@deepseek-ai/dsh-experimental-ui-tool-luopan`，只通过 product-pipeline overlay 挂载。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文 — 点击展开</summary>

采集器保持独立仓库：DSH 只读它的 schema，从不读它的代码；两张表的定义被逐字抄进测试夹具，因此 schema 漂移会以测试失败的形式暴露。连接在第一次工具调用时才懒开，这让插件加载——以及 `gen-tool-catalog` 的 schema 采集——不依赖任何机器本地文件。生产库最新一轮是两个月前的快照，因为采集本身已经停了；那是采集器的状态，不是本包的故障。

不发布运行时不变式伴生入口；该包只注册四个无状态只读工具，除工具 registry 自身的契约外，其唯一副作用是由各自服务拥有的持久附件写入。

</details>
