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

浏览器数据接口 `POST /__luopan/report/meta`、`/events`、`/board` 与 `/recommendations` 要求 `sessionId`、`reportId`、连接信任校验以及本租户任务中已发布的报告。不存在的任务会被拒绝而不会被创建；异动限定在固化批次内，榜单限定在批次轮次和已发布的范围内，推荐接口综合多轮走势给出类目均衡的推荐选品、信号标签与前置核实提示。两种分页视图都接受线路前缀内的精确 `scopeKey`，meta 返回 `scopeCounts` 与 `candidatesEnabled`。

候选与反馈接口 `POST /__luopan/candidates/list`、`/put`、`/outcome`、`/preferences` 与 `/remove` 使用相同的坐标和校验。线路取自已授权报告的批次，从不取自请求；记录存放在 `luopan_candidates` 存储域（第 2 版，兼容第 1 版）中，候选以 `<lane>:<productId>` 为键，偏好以 `<lane>` 为键。`put` 记录加入测款（`status: 'picked'`）或跳过（`status: 'dismissed'`），选 `shop_unfollowable` 时自动屏蔽店铺、选 `category_mismatch` 时下调类目权重；`outcome` 记录测款结果（`pending` / `hit` / `clicks_no_orders` / `no_traffic`），对出单类目提权并在脉冲款测不动时下调单轮脉冲权重；`preferences` 支持取消屏蔽店铺、恢复类目权重或重置本线路偏好；`list` 为测款商品附加 `compass.db` 最新一轮榜单状态（`still_climbing` / `holding` / `slipping` / `dropped` / `awaiting_next_round`）及待回填提醒标记。只有组合提供 `storageDomain` 时才注册候选接口；未挂载时候选接口返回 404，而 `/__luopan/report/recommendations` 仍返回基础推荐。`luopanReportAccess` 为模型工具提供相同授权。第 2 版投影从发布事件重建每份报告的授权前缀。[ui-luopan-report](../ui-luopan-report/README.zh.md) 负责卡片、推荐选品、测款跟踪和深链接导航。

<a id="config"></a>
## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `tokenFile` | `gateway/.luopan-internal-token` | 共享内部 token 文件；相对路径按后端工作目录解析（gateway supervisor 把它设为仓库根）。必须与 gateway 的 `luopan.tokenFile` 指向同一文件。 |
| `dbPath` | `D:\hyk_sort\apps\luopan\data\compass.db` | 采集端 `compass.db` 的绝对路径。 |
| `busyTimeoutMs` | `10000` | 单条语句等待采集端写锁的毫秒数。 |
| `defaultWorkspace` | `''` | 投递未指名 workspace 时使用的注册表 id 或路径；为空则任务不挂到任何 Workspace。 |
| `recommendationLimit` | `8` | 请求未指定上限时每份报告返回的主推荐商品数。 |
| `recommendationHistoryRounds` | `5` | 计算多轮排名轨迹与连涨稳定性时回看的最近快照轮数。 |
| `recommendationCategoryCap` | `2` | 其他类目仍有候选时单个类目最多占用的主推荐席位数。 |
| `surgeDeltaThreshold` | `50` | 判定黑马急升信号所需的单轮排名跃升阈值。 |
| `lowPriceCautionMax` | `15` | 触发 `low_price_margin` 低价薄利核实提示的人民币价格上限。 |
| `highPriceCautionMin` | `199` | 触发 `high_price_ticket` 高客单资金与退货提示的人民币价格下限。 |
| `ultraLowPriceMax` | `9.9` | 客单价达到或低于该上限（元）时下调推荐分数。 |
| `dismissCooldownDays` | `7` | 已跳过商品不再进入推荐列表的冷却天数。 |
| `feedbackReminderDays` | `3` | 加入测款且仍处于 `pending` 状态的商品触发回填提醒的天数阈值。 |

```yaml
- id: luopan-report
  name: '@deepseek-ai/dsh-experimental-luopan-report'
  config:
    dbPath: !!js process.env.LUOPAN_DB_PATH || 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db'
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

### 选品工具

#### 模型看到的内容

组合挂载了工具注册表时，插件注册 `luopan_recommendations`（报告的推荐清单，带分数、走势和核实提示）；同时挂载 `storageDomain` 时再注册 `luopan_candidates`（该线路的测款库，带在榜状态、测款结果、到期回填和当前偏好）与 `luopan_feedback`（把用户在对话里说出的选入、带原因的跳过或测款结果写回）。每次调用必须带 `reportId`，并像浏览器路由一样按发起调用的任务授权。读写执行的排序和候选操作与面板相同；写入只接受商品 ID，商品事实取自报告批次或已存记录。记录用 `via`（`panel` 或 `chat`）保存最近一次写入的来源。

#### Token 影响

注册了这些工具的组合，每次请求多带三份工具定义；每次调用保留其文本结果——至多 `recommendationLimit` 款主推加备选，或该线路的在测记录。

#### KV 缓存影响

工具定义是静态的，只把缓存的工具前缀延长一次；调用追加常规任务请求/结果历史。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **刻意的沙箱绕过**——`dbPath` 经 `node:sqlite` 打开，因为 `ctx.fs` 被限制在租户沙箱根内而采集端目录在其外；绕过仅限这一个配置文件，且只读打开。
- **不校验租户名**——信封里的 `user` 只做形态校验，不与运行中的租户比对；边界是每用户独立后端进程加 Workspace 解析，而 gateway 是唯一被允许把投递对准某个租户的组件。
- **线路名只覆盖两条已知线路**——`main` 渲染为大盘、`acc` 渲染为服配；未来的新线路在表格扩充前按原名渲染。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作背景——点击展开</summary>

批次账表（`report_delivery` 等）位于采集端数据库，经由 `@deepseek-ai/dsh-experimental-tool-luopan` 的 `db.ts` 查询——那是 `compass.db` 访问的唯一归宿；账表尚不存在的数据库读作「无批次」而不是报错。幂等状态是 host 侧 Session 投影（从不发给客户端），遵循仓库「resume 后的状态来自投影而非同步事件日志读取」的规则。追加 `luopan/report-published` 时，Session 列表活跃度会由 `packages/api/session-controller/src/list.ts` 中的事件处理器更新；它与 `image2/job-start` 使用相同的活跃度规则。

不发布运行时不变量伴随包；本包注册投影、投递接口、授权读取接口，以及基于一个存储域的候选接口；没有采集库的独立可变副本，候选记录也没有可能分叉的第二份副本。

</details>
