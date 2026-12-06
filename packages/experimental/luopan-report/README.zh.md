---
description: "罗盘报告投递的主机侧一半：在租户后端上提供 `POST /__luopan/internal/deliveries`，把采集端固化好的批次折叠进租户的每日报告任务（`luopan-<线路>-<YYYY-MM-DD>`），成为一张 `luopan/report-published` 卡片，并回以报告坐标——全程不启动模型。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-luopan-report

[English](README.md) | 中文

采集端 → gateway → 后端这条罗盘报告流水线的租户后端端点。gateway 已认证采集端、钉死线路 → 接收人映射，并转发 `{ version: 1, lane, batchId, user, workspace, scopePrefixes }`；本插件复核同一个共享内部 token，然后把批次发布为租户每日报告任务里的一张摘要卡，全程不启动模型回合。实验性、私有：只为磁盘上同时存有采集端 `compass.db` 的部署机存在。

## 概述

每个北京日历日、每条线路拥有一个确定性任务（`luopan-<lane>-<YYYY-MM-DD>`，标题 `大盘 · YYYY-MM-DD` / `服配 · YYYY-MM-DD`）。当天第一次投递创建（或收养）该任务并命名；每次投递追加一条 `luopan/report-published` 事件，事件只携带固化批次的坐标与摘要统计——完整商品行留在 `compass.db`，按需通过批次冻结的事件 ID 关联读出。一个 host 侧 Session 投影把已发布卡片折叠成 批次 → reportId 索引：相同 `batchId` 重复发布返回原坐标、不追加第二张卡，且序号在进程重启后依然成立。路由在 `sessions.flush` 完成后才应答；所有投递经插件内队列串行化，并发发布不会抢到同一个 `reportId`。卡片事件同时驱动任务列表的活跃度排序，让无模型执行的报告任务也能上浮。

## 目录

- [路由](#route)
- [投递流程](#delivery-flow)
- [推荐卡片](#recommendation-cards)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="route"></a>
## 路由

| 路由 | 方法 | 鉴权 | 行为 |
|---|---|---|---|
| `/__luopan/internal/deliveries` | `POST` | `x-dsh-luopan-token` 头，与 token 文件做常量时间比较（每请求重读，轮换 token 无需重启）；token 文件不可读时端点回答 404，与 gateway 的关闭态一致 | 校验信封（`version: 1`、紧凑的 `lane`/`batchId` 字符集、字符串 `user`/`workspace`、字符串数组 `scopePrefixes`、16 KiB 上限），然后走[投递流程](#delivery-flow)并回复 `{ reportId, sessionId, url, duplicate }`。未预期的内部异常回复 `{ error, reason }` 并带上失败消息——采集端日志是运维看到这次失败的唯一记录。 |

gateway 已把该头从所有浏览器转发请求中剥离，所以它在这里出现即证明请求来自 gateway；路由因此无需再做 cookie 校验。`url` 是相对深链接 `/?session=<id>&report=<n>`——采集端配上公网前缀用于企微摘要；链接在 Web 客户端的解析（以及签名登录跳转）由 ui-luopan-report 和 Gateway 负责。

-----

<a id="delivery-flow"></a>
## 投递流程

1. **读固化批次。** `compass.db` 通过 `node:sqlite` 惰性、只读打开。账本里没有的 `batchId` 回答 404；账本线路与信封线路不一致回答 400。
2. **解析每日任务。** 批次的 `beijing_time` 决定北京日期和任务 ID `luopan-<lane>-<YYYY-MM-DD>`；当天首次投递创建任务，后续投递恢复它。投递的 `workspace`（回落到 `defaultWorkspace`）先按 id 再按路径在本租户注册表中解析；任务会挂到该工作区，工作目录不匹配时投递失败。
3. **幂等发布。** `luopanReports` 投影——resume 时从事件日志重建——把每个已发布 `batchId` 映射到它的 `reportId`。重复投递返回原坐标并带 `duplicate: true`；新批次以 `reportId = reports.length + 1` 追加 `luopan/report-published`，当天第一次追加还把任务重命名为 `罗盘<线路名> · <日期>`。
4. **落盘后才应答。** 应答前等待 `sessions.flush`，所以采集端只在卡片真正写盘后才把批次标记为已发布；否则保留待投递并不变地重发原批次。

-----

浏览器数据接口 `POST /__luopan/report/meta`、`/events`、`/board` 要求 `sessionId`、`reportId`、连接信任校验以及本租户任务中已发布的报告。不存在的任务会被拒绝而不会被创建；异动限定在固化批次内，榜单限定在批次轮次和已发布的范围内。两种视图都接受线路前缀内的精确 `scopeKey`，meta 还返回 `scopeCounts`，即批次内每个榜单的固化异动数。

候选接口 `POST /__luopan/candidates/list`、`/put`、`/remove` 使用相同的坐标和校验。线路取自已授权报告的批次，从不取自请求；候选存放在 `luopan_candidates` 存储域中，以 `<lane>:<productId>` 为键，因此一次选择由本租户该线路的所有报告共享。`put` 校验并限制商品字段（数字商品 ID、文本长度上限、每条线路最多 500 件候选），同一商品再次加入时保留首次加入的时间和来源报告；`remove` 返回记录是否存在；`list` 按加入时间从新到旧返回该线路的候选。只有组合提供 `storageDomain` 时才注册这些接口；否则它们返回 404，面板隐藏候选控件。`luopanReportAccess` 为模型工具提供相同授权。第 2 版投影从发布事件重建每份报告的授权前缀。[ui-luopan-report](../ui-luopan-report/README.zh.md) 负责卡片、分页和深链接导航。

<a id="recommendation-cards"></a>
## 推荐卡片

要按租户角色管理推荐选品权限，在 `luopan-report` 中设置 `requirePicksAccess: true`，并为获准的租户挂载 `@deepseek-ai/dsh-experimental-luopan-report/picks-access`。缺少授权时，推荐卡片数据、选品库操作、推荐投递、已通过凭证校验的买手及其他来源交件均返回 HTTP 403。配置的 Notion 交件同步在授权插件挂载期间运行。普通报告投递和候选接口继续执行各自的校验。

`picks` 线路发布的是推荐表，而不是采集批次。`pnpm luopan:import-picks <csv> --category 围巾`（在存有 `picks.db` 的机器上运行）按表头名解析推荐表——只要求「商品」「结论」两列，列顺序和多出的列都不影响——并把一个固化批次写入 `picks.db`（`pick_batch` + `pick_item`；默认 `D:\hyk_sort\apps\luopan-picks\picks.db`，可用 `--db` 或 `LUOPAN_PICKS_DB_PATH` 覆盖）。批次 id 是来源、品类和文件字节的摘要，同一文件再次导入会复用原批次。导入时还会从采集端的 `compass.db`（`--compass`，默认 `LUOPAN_DB_PATH` 或服务机路径；先查快照，再查异动）把每个商品最新的主图和抖音商品链接复制进该行；商品未被采集过或 `compass.db` 不可读时留空，不会失败，再次导入同一文件会补上仍为空的值。随后 `--gateway <url>` 带共享 token 发送 `{ version: 1, lane: "picks", batchId }`，由 gateway 分发；`--backend <url>` 把完整信封直接发给一个后端，用于本地测试。

`picks` 投递从 `picks.db` 而不是 `compass.db` 读批次，并跳过范围校验（推荐表不是榜单切片）。它折叠进 `luopan-picks-<日期>`（标题 `推荐 · <日期>`，日期取导入时的北京日期），成为一条只带计数的 `luopan/picks-published` 事件——品类、来源、榜单窗口、各结论行数，以及 `revision`（当天该品类已有几张表，改过的表因此显示为更新版）。host 侧 `luopanPicks` 投影让重复投递和 `luopanReports` 一样幂等，应答的 `url` 是 `/?session=<id>&picks=<n>`。

`POST /__luopan/picks/items { sessionId, pickId }` 为浏览器卡片返回 `{ card, items }`。它经过同一道连接校验，只接受已存在的 `luopan-picks-<日期>` 任务，并要求本租户 `luopanPicks` 索引里有这张卡，之后才读 `picks.db`。导入的推荐保留已存的 `image` 和 `productUrl`。同一次应答会加上从 `recommendationDbPath` 打分得到的算法行（只读副本；该副本在卡片北京日期没有已发布批次时为空）以及从已同步交件或 `buyerSnapshotPath` 读取的买手选品。买手选品和直接交件缺少主图时，卡片从推荐副本按商品 ID 取最新采集到的匹配主图。应答带两组来源的 `sources`。两组都不用示例商品填充。拿货价只有当表格单元格本身就是价格时才填；未确认 1688 线索旁的价格只作为线索价保留。

`POST /__luopan/picks/library` 使用相同的卡片授权，支持读取、加入、移除以及保存或撤回结果。`luopan_picks_library` 存储域在本租户后端为每张卡片保存至多 1,000 条在库和已移除记录。移除保留加入日期和测款结果，之后重新加入同一张卡片时恢复。运行组合需要提供 `storageDomain`。

买手用专用 `x-dsh-buyer-token` 向 `POST /__luopan/internal/buyer-submissions` 提交最终 CSV，请求为 `{ version: 1, date, category, batchId, fileName, csv }`，日期取原交件的北京时间。文件名可用围巾的 `押注_MMDD.csv`、`押注_<类目>_MMDD.csv` 或 `推荐_<类目>_MMDD.csv`。表头须包含日期、标题和商品页。只有表头的文件会记录本批已交且没有选品。服务把 CSV 写入 `picks.db`，等当日卡片落盘后返回 `{ batchId, rowCount, duplicate, sessionId, reportId, url }`。用原批次号和原文重试会定位到同一张卡片，即使此后已经交了更正版。用新批次号可以更正同一张卡片。同批次号内容不同会返回 `409`。

本机接收交件时，在选品服务所在电脑运行 `python scripts/submit-buyer.py --watch-inbox <目录>`。Grok Bot 把 UTF-8 的 `buyer-handoff-YYYY-MM-DD-<类目>.json` 传到该目录，文件内容是 `{ date, category, fileName, csv }`。监听程序等文件写完，保留原件，收到选品服务确认后在同目录写入 `<文件名去掉扩展名>.receipt.json`。遇到暂时性故障，程序用原批次号重试。更正文件使用独立文件名，例如以 `~r2.json` 结尾。

单次交件可以运行 `python scripts/submit-buyer.py --date 2026-11-29 --category 围巾 --file 押注_1129.csv`。脚本从同目录的 `buyer-submit.local.json` 或 `--config` 指定的文件读取接口 `url` 和专用凭证 `tokenFile`。若从标准输入传入 UTF-8 CSV 原文，将 `--file` 换成 `--file-name 押注_1129.csv`。凭证仅存于客户端电脑。远程接入使用 HTTPS，并把请求转到目标选品服务。

同日同类目优先读取直接交件。设置 `notionHandoffs.buyerThrough` 后，Notion 只提供截至该北京时间日期的买手历史交件，1688 交件继续从 `since` 起同步。同步读取 Notion 托管的附件或代码块，失败时保留上次成功的交件。1688 选款表保留原始状态供运营评审。

### 按来源直接交件

在目标租户配置 `pickDeliverySources`，让多个来源向 `picks.db` 提交独立批次。各来源登记稳定的 `sourceId`、当前提交者 `producerId` 和显示的腿（`legId` 和 `legLabel`）。可写来源使用独立凭证文件，省略凭证文件时只能读取该来源。`algorithm` 使用已本地化的算法推荐标题。租户读取自己配置的直接交件来源。来源和提交者标识保存在交件记录里。

`POST /__luopan/internal/pick-deliveries` 接收 `x-dsh-pick-token` 和 `{ version: 2, idempotencyKey, date, category, fileName, csv }`。UTF-8 CSV 需有 `日期`、`标题`、`商品页` 三列。`date` 是原交件的北京时间业务日期。只交表头表示已交件、空选。启用 `scoreBuyerBets` 后，`押注_` 文件中的商品必须在 `稳或冲` 或 `类型` 列填写 `稳` 或 `冲` 才能进入买手计分。

回执确认 `batchId`、`revision`、`rowCount` 和当日卡片链接。同一交件键与内容可重试并取回原版本回执。更正时提交新交件键，并用 `corrects: { batchId, revision }` 指明当前版本。更正版本过期或同键提交不同内容时返回 409。各版本保留原始 CSV 和商品明细。卡片和新的对账读取各批次最新版，已发布的对账保留当时的批次号和版本号。

脚本配置指向版本 2 接口后，运行 `python scripts/submit-buyer.py --config source.local.json --date 2026-11-29 --category 围巾 --file 交件.csv --idempotency-key scarf-1129-01`。更正时更换交件键并追加 `--corrects <batchId> <revision>`。本地收件监听使用上文的买手接口。

<a id="config"></a>
## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `tokenFile` | `gateway/.luopan-internal-token` | 共享内部 token 文件；相对路径按后端工作目录解析（gateway supervisor 把它设为仓库根）。必须与 gateway 的 `luopan.tokenFile` 指向同一文件。 |
| `dbPath` | `D:\hyk_sort\apps\luopan\data\compass.db` | 采集端 `compass.db` 的绝对路径。 |
| `busyTimeoutMs` | `10000` | 单条语句等待采集端写锁的毫秒数。 |
| `defaultWorkspace` | `''` | 投递未指名 workspace 时使用的注册表 id 或路径；为空则任务不挂到任何 Workspace。 |
| `picksDbPath` | `D:\hyk_sort\apps\luopan-picks\picks.db` | `picks` 线路读取的推荐库 `picks.db` 的绝对路径。 |
| `requirePicksAccess` | `false` | 读取、写入或投递推荐选品时要求单独的租户授权。 |
| `recommendationDbPath` | `''` | 算法打分用的只读 `compass.db` 副本。为空时，若设置了 `DSH_HOME`，则用 `$DSH_HOME/compass.db`，从不用 `dbPath`。 |
| `buyerSnapshotPath` | `''` | 买手交件 CSV 文件或目录。为空时，若设置了 `DSH_HOME`，则用 `$DSH_HOME/buyer-picks`。 |
| `buyerSubmissionTokenFile` | `''` | 买手提交接口专用的写入凭证文件。为空时关闭写入。相对路径按后端工作目录解析。 |
| `pickDeliverySources` | `[]` | 此租户可读取的直接交件来源。设置 `sourceId`、`legId`、`legLabel` 和 `producerId`。添加独立 `tokenFile` 即可写入。`scoreBuyerBets` 默认关闭。 |
| `notionHandoffs` | 省略 | 只读同步 Notion。在目标租户设置 `tokenFile`、`buyerDataSource` 和 `sourcingDataSource`。`since` 默认 `2026-11-24`，`pollMs` 默认 `300000`。启用直接交件时，用 `buyerThrough` 指定从 Notion 导入买手历史的最后一天。 |
| `recommendationLimit` | `8` | 一张卡片保留的算法行数，分数高的在前。 |

```yaml
- id: luopan-report
  name: '@deepseek-ai/dsh-experimental-luopan-report'
  config:
    dbPath: !!js process.env.LUOPAN_DB_PATH || 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db'
    picksDbPath: !!js process.env.LUOPAN_PICKS_DB_PATH || 'D:\\hyk_sort\\apps\\luopan-picks\\picks.db'
    recommendationDbPath: ''
    buyerSnapshotPath: ''
```

<a id="model-experience"></a>
## 模型体验

### 批次投递

#### 模型看到的内容

唯一对模型可见的输入是 `luopan/report-published` 事件卡片——坐标、批次统计与积压标识——它把每日任务变成报告阅读上下文；投递本身从不启动模型回合。

#### Token 影响

投递无 Token 影响；端点折叠批次并落盘任务，无需模型请求。

#### KV 缓存影响

无；卡片追加普通任务历史，不使任何既有前缀失效。

### 报告读取

#### 模型看到的内容

`luopanReportAccess` 对模型工具施加与浏览器路由相同的租户与范围授权；关于报告的问题到达工具时已带 `reportId`，超出已发布范围的查询会被工具拒绝。

#### Token 影响

只有每次工具读取保留的结果或错误。

#### KV 缓存影响

工具读取追加常规任务请求/结果历史，不使既有缓存条目失效。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **刻意的沙箱绕过**——`dbPath`、`picksDbPath` 和 `recommendationDbPath` 经 `node:sqlite` 打开，因为 `ctx.fs` 被限制在租户沙箱根内而这些库在其外；采集库和打分副本只读打开。启用 Notion 同步后，在 `picksDbPath` 保存交件和每日推荐卡记录。
- **不校验租户名**——信封里的 `user` 只做形态校验，不与运行中的租户比对；边界是每用户独立后端进程加 Workspace 解析，而 gateway 是唯一被允许把投递对准某个租户的组件。
- **线路名只覆盖已知线路**——`main` 渲染为大盘、`acc` 渲染为服配、`picks` 渲染为推荐；未来的新线路在表格扩充前按原名渲染。
- **推荐打分**。表里存下的行没有攀升。同一次应答里的算法行带从副本打出的名次轨迹。打分阈值（`recommendationHistoryRounds` 5、`surgeDeltaThreshold` 50、`lowPriceCautionMax` 15、`highPriceCautionMin` 199、`ultraLowPriceMax` 9.9）是配置项。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景——点击展开</summary>

批次账表（`report_delivery` 等）位于采集端数据库，经由 `@deepseek-ai/dsh-experimental-tool-luopan` 的 `db.ts` 查询——那是 `compass.db` 访问的唯一归宿；账表尚不存在的数据库读作「无批次」而不是报错。幂等状态是 host 侧 Session 投影（从不发给客户端），遵循仓库「resume 后的状态来自投影而非同步事件日志读取」的规则。追加 `luopan/report-published` 时，Session 列表活跃度会由 `packages/api/session-controller/src/list.ts` 中的事件处理器更新；它与 `image2/job-start` 使用相同的活跃度规则。

采集端负责榜单数据。租户的候选和测款记录分别由各自的存储域保存。

</details>
