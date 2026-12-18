---
description: "罗盘报告投递的主机侧一半：在租户后端上提供 `POST /__luopan/internal/deliveries`，把采集端固化好的批次折叠进租户的每日报告任务（`luopan-<线路>-<YYYY-MM-DD>`），成为一张 `plugin:luopan-report/report-published` 卡片，并回以报告坐标——全程不启动模型。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-luopan-report

[English](README.md) | 中文

采集端 → gateway → 后端这条罗盘报告流水线的租户后端端点。gateway 已认证采集端、钉死线路 → 接收人映射，并转发 `{ version: 1, lane, batchId, user, workspace, scopePrefixes }`；本插件复核同一个共享内部 token，然后把批次发布为租户每日报告任务里的一张摘要卡，全程不启动模型回合。实验性、私有：只为磁盘上同时存有采集端 `compass.db` 的部署机存在。

## 概述

每个北京日历日、每条线路拥有一个确定性任务（`luopan-<lane>-<YYYY-MM-DD>`，标题 `大盘 · YYYY-MM-DD` / `服配 · YYYY-MM-DD`）。当天第一次投递创建（或收养）该任务并命名；每次投递追加一条 `plugin:luopan-report/report-published` 事件，事件只携带固化批次的坐标与摘要统计——完整商品行留在 `compass.db`，按需通过批次冻结的事件 ID 关联读出。一个 host 侧 Session 投影把已发布卡片折叠成 批次 → reportId 索引：相同 `batchId` 重复发布返回原坐标、不追加第二张卡，且序号在进程重启后依然成立。路由在 `sessions.flush` 完成后才应答；所有投递经插件内队列串行化，并发发布不会抢到同一个 `reportId`。卡片事件同时驱动任务列表的活跃度排序，让无模型执行的报告任务也能上浮。 新发布使用插件记录，已有的 `luopan/report-published` 和 `luopan/picks-published` 事件仍可读取。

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
3. **幂等发布。** `luopanReports` 投影——resume 时从事件日志重建——把每个已发布 `batchId` 映射到它的 `reportId`。重复投递返回原坐标并带 `duplicate: true`；新批次以 `reportId = reports.length + 1` 追加 `plugin:luopan-report/report-published`，当天第一次追加还把任务重命名为 `罗盘<线路名> · <日期>`。
4. **落盘后才应答。** 应答前等待 `sessions.flush`，所以采集端只在卡片真正写盘后才把批次标记为已发布；否则保留待投递并不变地重发原批次。

-----

浏览器数据接口 `POST /__luopan/report/meta`、`/events`、`/board` 要求 `sessionId`、`reportId`、连接信任校验以及本租户任务中已发布的报告。不存在的任务会被拒绝而不会被创建；异动限定在固化批次内，榜单限定在批次轮次和已发布的范围内。两种视图都接受线路前缀内的精确 `scopeKey`，meta 还返回 `scopeCounts`，即批次内每个榜单的固化异动数。

候选接口 `POST /__luopan/candidates/list`、`/put`、`/remove` 使用相同的坐标和校验。线路取自已授权报告的批次，从不取自请求；候选存放在 `luopan_candidates` 存储域中，以 `<lane>:<productId>` 为键，因此一次选择由本租户该线路的所有报告共享。`put` 校验并限制商品字段（数字商品 ID、文本长度上限、每条线路最多 500 件候选），同一商品再次加入时保留首次加入的时间和来源报告；`remove` 返回记录是否存在；`list` 按加入时间从新到旧返回该线路的候选。只有组合提供 `storageDomain` 时才注册这些接口；否则它们返回 404，面板隐藏候选控件。`luopanReportAccess` 为模型工具提供相同授权。第 2 版投影从发布事件重建每份报告的授权前缀。[ui-luopan-report](../ui-luopan-report/README.zh.md) 负责卡片、分页和深链接导航。

<a id="recommendation-cards"></a>
## 推荐卡片

`picks` 线路从 `picks.db` 投递已固化的选品数据。Grok 核查报告和算法结果各自都能独立发布批次。在存放正式推荐库的机器上运行导入命令。以下示例先将批次写到本机。

```sh
pnpm luopan:import-picks ./report.csv --category 围巾 --date 2026-01-10 --db ./official/picks.db
pnpm luopan:import-picks --algorithm --category 围巾 --date 2026-01-10 --copy ./ledger-copy/compass.db --db ./official/picks.db
```

CSV 导入按表头读取「商品」和「结论」，保留原报告每行结论。命令能从抖音和罗盘商品详情链接识别商品编号，保留商品页，也可用 `--compass <path>` 补齐主图与链接。首次省略 `--date` 时，业务日取导入当天的北京日期。同一文件隔日重试时继续省略日期，会复用首次批次；要把同一文件发布到另一个业务日，须显式传入 `--date`。

采集端记录发布并更新副本后，对每个目标品类运行一次算法导入。命令计算指定北京业务日内所有已发布批次的本品类推荐，保留每件商品的最好得分、理由与名次轨迹。`--limit` 设置入选数上限。当日首次选品为空时不生成算法卡。若已发布榜单仍有该品类的实际名次，重新计算后没有推荐，则生成一份空修订，撤回此前的入选商品。榜单缺失时保留原推荐。批次及观察轮次标识源版本，重复投递沿用原有发布顺序。

加 `--gateway <delivery-endpoint-url>`，并按需指定 `--token-file <path>`，即可将存好的批次发给配置的收件人。`--backend <url>` 可直接发给单个测试后端。重复导入并投递相同内容会复用原批次和卡片。`plugin:luopan-report/picks-published` 事件记录批次坐标、品类、数量和版本。深链接为 `/?session=luopan-picks-YYYY-MM-DD&picks=<n>`。

`POST /__luopan/picks/items` 接收已发布卡片的 `sessionId` 和 `pickId`。`items` 保留该份原报告的行；`recommendations` 汇总当天已发给当前租户的卡片中获明确推荐的商品，并保留各来源理由。不同店铺的商品编号不同时分别展示。`saved` 是当前租户持久保存的待测清单。`POST /__luopan/picks/library/put` 加入待测时，后端校验本租户能打开指定正式卡且该卡确有推荐该商品。`/__luopan/picks/library/remove` 移出商品，`/__luopan/picks/library/result` 登记或清除测款结果。打开卡片只读取已发布的数据。

如需独立于报告控制推荐功能，在 `luopan-report` 中设置 `requirePicksAccess: true`，并为获授权租户挂载 `@deepseek-ai/dsh-experimental-luopan-report/picks-access`。未挂载该插件时，选品投递和四个选品数据接口返回 403；报告投递和报告接口仍可使用。没有此策略的组合默认使用 `false`。撤权不会删除已有会话：会话 API 仍可读取发布事件中的品类、数量等元数据。

<a id="private-buyer-trial-import"></a>
### 内部买手试跑导入

单独运行[试跑导入脚本](scripts/sync_buyer_trials.py)，写入专用内部 SQLite 文件。输入为包含起止日期的北京业务日期范围、UTF-8 交件 CSV（可带 BOM）及可选的对账结果文件。运营报告服务和发卡命令不读取试跑库。

```sh
python packages/experimental/luopan-report/scripts/sync_buyer_trials.py --bets-dir ./handoffs --db ./internal/buyer-trials.sqlite3 --from-date 2026-01-01 --through-date 2026-01-10 --outcomes ./internal/scored.json
```

按日同步时保持历史起始日，逐日推进截止日，以接收迟到交件、更正和对账结果。缺文件与只含表头的零注交件分别计数。更正交件在原文件名末尾、扩展名前加 `_更正`，后续订正可用 `_更正2`。重复运行后，每个品类每天仍只有一份生效交件。`current_trial_bet` 视图列出当前有效的押注及结果。

版本 1 的结果文件逐行给出交件相对 `--bets-dir` 的路径（使用 `/`）、原始字节的 SHA-256 摘要，以及从 1 起计的 CSV 数据行号（表头与空行除外）。日期和品类必须与交件一致。`status` 取 `pending`、`unverified`、`excluded`、`hit` 或 `miss`，名次填正整数或 `null`。`startingRank`、带时区偏移的 `checkedAt` 和 `note` 均可选。对账程序尚未给出该笔结果时，视图显示 `awaiting_result`。结果与原件不匹配时，本轮同步整批回滚。

```json
{"version":1,"rows":[{"file":"押注_0101.csv","sha256":"<sha256 of original CSV bytes>","row":1,"date":"2026-01-01","category":"围巾","status":"hit","startingRank":4,"rank":3,"checkedAt":"2026-01-04T16:55:00+08:00"}]}
```

<a id="config"></a>
## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `tokenFile` | `gateway/.luopan-internal-token` | 共享内部 token 文件；相对路径按后端工作目录解析（gateway supervisor 把它设为仓库根）。必须与 gateway 的 `luopan.tokenFile` 指向同一文件。 |
| `dbPath` | `D:\hyk_sort\apps\luopan\data\compass.db` | 采集端 `compass.db` 的绝对路径。 |
| `busyTimeoutMs` | `10000` | 单条语句等待采集端写锁的毫秒数。 |
| `defaultWorkspace` | `''` | 投递未指名 workspace 时使用的注册表 id 或路径；为空则任务不挂到任何 Workspace。 |
| `picksDbPath` | `D:\hyk_sort\apps\luopan-picks\picks.db` | `picks` 线路读取的推荐库 `picks.db` 的绝对路径。 |
| `requirePicksAccess` | `false` | 推荐投递和数据访问需要单独挂载选品授权插件。 |

```yaml
- id: luopan-report
  name: '@deepseek-ai/dsh-experimental-luopan-report'
  config:
    dbPath: !!js process.env.LUOPAN_DB_PATH || 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db'
    picksDbPath: !!js process.env.LUOPAN_PICKS_DB_PATH || 'D:\\hyk_sort\\apps\\luopan-picks\\picks.db'
```

<a id="model-experience"></a>
## 模型体验

### 批次投递

#### 模型看到的内容

唯一对模型可见的输入是 `plugin:luopan-report/report-published` 事件卡片——坐标、批次统计与积压标识——它把每日任务变成报告阅读上下文；投递本身从不启动模型回合。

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

- 租户后端通过 `node:sqlite` 只读打开配置的采集库和正式推荐库。内部试跑导入需单独指定本地数据库。
- **不校验租户名**——信封里的 `user` 只做形态校验，不与运行中的租户比对；边界是每用户独立后端进程加 Workspace 解析，而 gateway 是唯一被允许把投递对准某个租户的组件。
- **线路名只覆盖已知线路**——`main` 渲染为大盘、`acc` 渲染为服配、`picks` 渲染为推荐；未来的新线路在表格扩充前按原名渲染。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景——点击展开</summary>

批次账表（`report_delivery` 等）位于采集端数据库，经由 `@deepseek-ai/dsh-experimental-tool-luopan` 的 `db.ts` 查询——那是 `compass.db` 访问的唯一归宿；账表尚不存在的数据库读作「无批次」而不是报错。幂等状态是 host 侧 Session 投影（从不发给客户端），遵循仓库「resume 后的状态来自投影而非同步事件日志读取」的规则。追加 `plugin:luopan-report/report-published` 时，Session 列表活跃度会由 `packages/api/session-controller/src/list.ts` 中的事件处理器更新；它与 `image2/job-start` 使用相同的活跃度规则。

任务投影记录已发布报告与推荐卡片的坐标。采集器保存固化的榜单数据，租户存储保存已选商品。

</details>
