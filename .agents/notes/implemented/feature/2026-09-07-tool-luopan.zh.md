# Agent Note: 罗盘榜单看板做成只读工具包

Status: implemented

[English](2026-09-07-tool-luopan.md) | 中文

## Problem

luopan（`D:\workspace\claude\code\luopan`，部署在 `D:\hyk_sort\apps\luopan`）是一个独立的 Python + Playwright 机器人：它开一个专用 Chrome 抓抖音罗盘的短视频 TOP200 榜，写进 `data/compass.db`，跟上一轮比对，把新进榜与排名上升推到企微群，并把同样的行同步进飞书多维表格。飞书表就是那块看板，而它已经不好使了。飞书取消了「链接自动转附件」，商品图列退化成一串死链接——最需要图的那块榜单反而一张图都看不到。更麻烦的是，那张表只能回答「最新一轮有什么异动」；跨轮次的问题（「这个商品这两个月排名怎么走的」「防晒类目最近哪些款反复上榜」）根本无处安放。另外，飞书写入链路其实早就断了：`notify/lark.py` 走 `--as user` 认证，那个 refresh token 在 2026-07-29 就过期了。

## Decision

把看板搬进 DSH 对话，新建私有包 `packages/experimental/tool-luopan`，沿用 `tool-dewu-bridge` 立下的范式：私有业务工具、指向仓库外的检出目录、机器本地路径作为 `Config` 字段、放进 `packages/experimental/AGENTS.md` 定义的「不进入正式发布的私有原型」这一组。

- **永远只读。** `openCompassDatabase` 用 `node:sqlite` 的 `new DatabaseSync(path, { readOnly: true, timeout })` 打开文件——这个模块已经通过 `storage-sqlite` 与 `session-query-sqlite` 成为运行时的一部分，不引入任何新依赖。不发 DDL、不发 DML、不起子进程。采集、比对、调度与企微推送全部留在 Python 项目里。
- **四个工具。** `luopan_runs` 列轮次（北京时间标签、异动条数、覆盖榜单）。`luopan_events` 是看板本体：按 scope 前缀、类目子串与事件类型筛选某一轮的异动，用采集器 `notify/templates.py` 的分组标题与顺序投影，让同一轮在 DSH 里和在群里读起来完全一致。`luopan_board` 直接读整张 `products_snapshot`，因此返回该 scope 前缀下每个命中榜单的任意名次段（整榜、固定窗口、榜尾行）——`luopan_events` 从不携带的*未变动*名次只出现在这里，读取走 `(run_id, scope_key)` 索引，每行带上一轮名次和带符号升幅。`luopan_product` 跟踪单商品的 `(run_id, scope_key, rank)` 观测与它触发过的事件——飞书表永远答不了的那个跨轮次问题。相邻轮次 join 与 Web 卡片由[列表卡片 Agent Note](2026-09-16-luopan-list-cards.zh.md)拥有。
- **名次段按行读，不靠算术。** 生产榜单有 130–200 个名次、名次范围不一定连续，所以 `luopan_board` 给每段配上该榜本轮的真实名次数与最高名次，榜尾按名次顺序取最后几行（`ROW_NUMBER() ... ORDER BY rank DESC PARTITION BY scope_key`），同时拒绝一次调用同时给 tail 和名次窗口——不做「按优先级裁决」的隐式处理；一轮没任何异动也照样有榜单，所以「缺省读最新一轮」经由 `latestSnapshotRunId` 查 `products_snapshot` 而不是 `ranking_event`。
- **业务带原样透传。** 每行快照带 `price_range` 与被掩饰的 `pay_amount` / `clicks` / `card_order_count` 带——抖音除了价格全给带，把带折成一个数等于编造榜单没给出的精度。`conversion_rate` 有意不投影：列存在但生产行上全是空的。同样的带也搭在 `luopan_product` 的走势点上。
- **数据库文件绕开 `ctx.fs` 打开。** 检出目录在租户沙箱根之外，因此直接按路径打开，与 `tool-dewu-bridge` 读它的 `bridgeRoot` 是同一处理。旁路仅限这一个配置声明的文件，且只读。
- **连接懒开。** `apply` 装一个 `database()` 闭包在首次调用时才打开，并挂一个 `ctx.effect` 负责关闭。于是加载插件本身不要求那个文件存在，`gen-tool-catalog` 的 schema 采集——以及任何没装采集器的机器——照常可用。
- **飞书就地退役。** 不做迁移：Python 侧 `LARK_BASE_APP_TOKEN` 留空，`notify/lark.py` 自己就会跳过。企微 webhook 在 Python 侧原样保留。

## 商品图

一轮有 60–78 条事件，而图只有原图可拿，全挂上去会把上下文打爆。实测商品图 p50 = 327 KB，p90 = 1.5 MB，最大 4.7 MB，16% 超过 1 MB。CDN 给不了缩略图：`~tplv-*` 缩放模板返回 404，`?x-oss-process` 被忽略、照样返回原图。它能给的是 URL 自带的元数据——尾部 `_sx_<bytes>_www<w>-<h>`，抽样 400 条全部可解析。于是预算就读 URL 自称的体积，**在花掉一次 HTTP 请求之前**跳过超预算的图；`maxImages`（默认 24）卡张数；每一种失败（非 200、超时、字节格式不认、附件库的 admission 拒绝）都只丢这一张继续往下走——文本结果始终完整。媒体类型靠 magic bytes 嗅探而不信 CDN 的 `content-type`，因为实测同一个 `jpeg_m_` 前缀的 URL 里混着真 PNG，而附件库校验的是字节本身。除非 `attachImages` 为 `never`，对话卡片会下载这些图。`withImages` 默认关闭，是把图也喂给模型的额外开关；`attachImages`（`auto | always | never`）再依据当前路由的 `inputModalities` 决定模型是否看得见，语义与 `tool-dewu-bridge` 相同。`luopan_events` 与 `luopan_board` 通过一个 `resolveImages` 共享这段逻辑，因此 board 调用会对它实际返回的行用同一个预算决策。

## Alternatives considered

- **做成 Skill 而不是包：** 否决。Skill 是 markdown 加 bash 调脚本，够不到 `ctx.attachments.saveImage()`，商品图就挂不进对话——而图正是这块看板必须搬家的原因。做成一等公民包的代价是 `packages/*/*/src` 的每文件 100% 覆盖率闸门，`packages/experimental/*` 并不豁免（`vitest.config.ts` 是逐路径列白名单的），测试大约占四成工作量。接受。
- **按计划叫 `queryTimeoutMs`、含义是「单次查询预算」：** 否决，改名 `busyTimeoutMs`。`node:sqlite` 是同步 API 且不暴露 `interrupt()`，没有任何办法取消一条正在跑的语句。唯一真实存在的旋钮是 `DatabaseSync` 的 `timeout`，它是 SQLite 的 busy handler，限定语句等待采集器写锁的时长。配置项按它真正做的事情命名。
- **`luopan_runs` 里给出去重商品数：** 放弃。轮次摘要来自一次 `(run_id, scope_key)` 分组、在 JS 里折叠；跨榜单去重的商品数没法在同一次分组里拿到，而为一个事件行本已近似给出的数字（一行就是一个商品，同轮跨榜重复很少）再加一次全表扫描并不划算。工具返回 `runId / label / events / scopeKeys`。
- **给 `products_snapshot` 加 `product_id` 索引：** 否决，且本来也做不到。按商品的查询在 298 MB 生产库上是全表扫，约 970 ms，标题 `LIKE` 约 719 ms——一次工具调用等这么久可以接受，而只读连接根本建不了索引。
- **提交二进制 `fixture.db`：** 否决。包内夹具与 Loader driver 都用抄自采集器 `db/schema.sql` 的 SQL 现建库，种子可 review，schema 漂移会以测试失败的形式暴露，而不是变成一个不透明的二进制块。
- **相信 CDN 的 `content-type`：** 否决，理由见上。
- **发布 `./invariant`：** 不发。包只注册四个无状态只读工具，没有会分叉的独立观测；README 里写明了原因，措辞照 `tool-dewu-bridge` 的 README。
- **接管采集，或者接收推送：** 留待后续。重新注册计划任务、按 `tool-dewu-sourcing` 的方式用 `ctx.jobs` 跑 `python run.py --multi`、加一个从 `products_snapshot` 现算任意两轮差异的 `luopan_compare(runIdA, runIdB, scope)`、以及用 `dsh-webhook` adapter 让采集器主动开会话，都是更后面的事。数据库是共享的，这些都不会改动这一层只读实现。相邻轮次名次与专用列表卡片由[列表卡片 Agent Note](2026-09-16-luopan-list-cards.zh.md)拥有。

## Consequences

看板现在是一段对话：`luopan_runs` / `luopan_events` / `luopan_board` / `luopan_product` 注册在 `ctx.tools` 上，出现在 `docs/tool-catalog.md` 里，并可通过 `LUOPAN_DB_PATH` 从 `examples/web-cordis/product-pipeline.cordis.yml` overlay 接入（部署路径是 `D:\hyk_sort\apps\luopan\data\compass.db`，`Config` 默认值是本机开发检出）。飞书写入链路在 Python 侧以配置方式退役，DSH 这边不做替代实现。每一项部署事实——数据库路径、默认 scope 前缀、行数上限、图片预算、锁等待时长——都是 `Config` 字段，符合 `AGENTS.md` 的「No hardcoded tunables in plugins」；两个防止模型传出离谱参数、保护结果大小的固定边界（`MAX_ROWS = 200`、`MAX_PRODUCTS = 20`）留作模块常量，因为它们不是部署旋钮。`tests/db.spec.ts`、`images.spec.ts`、`format.spec.ts`、`presentation.spec.ts`、`tool.spec.ts` 把 `src/**` 的每文件覆盖率做到 100%，`tests/loader.spec.ts` 走真实的 `app/boot` 路径把组合启起来打一个种子库，断言四个 schema、它们在 assembled prompt 里的可见性，以及渲染出的看板、名次段与走势文本。有一件事这几个工具修不了：采集本身在 2026-07-08 就停了（`data/cron_multi.log` 最后写入是那天，计划任务里也查不到 luopan），所以在有人重启采集之前，这些工具能返回的最新一轮就是 `2026-07-08T08:17:41Z`。
