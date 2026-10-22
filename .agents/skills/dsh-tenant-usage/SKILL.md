---
name: dsh-tenant-usage
description: 统计 DSH 各租户的使用情况（会话、消息、轮次、工具/技能调用及出错、模型、Image2、商品套图、剪辑任务），找出哪些功能用得多。当用户说"看看租户用量/租户怎么用的/哪些功能用得多/使用统计/用量报表"时使用。只读脚本，不改任何租户数据。
---

# DSH 租户用量统计

脚本：[`scripts/tenant-usage-report.mjs`](scripts/tenant-usage-report.mjs)，零依赖，需要 Node ≥ 22.15（用到 `zlib` 的 zstd）。

## 数据从哪来

网关给每个登录名一份独立的 DSH_HOME（`<tenantRoot>\<登录名>`），脚本逐个扫描：

| 统计项 | 来源 |
|---|---|
| 会话、用户消息、对话轮次、工具/技能调用与出错、模型 | `sessions\**\session.v*.jsonl.zstd`（每个会话目录只读最高版本；分叉会话跳过从父会话继承的那段，`session/end-seed {inherited:true}` 之前；子代理会话只计个数） |
| Image2 任务、出图数、模型、比例 | `storages\image2_history.json` |
| 商品套图任务、模板、成功/失败 | `storages\product_jobs.json` |
| 剪辑任务 | `script-cut\*\task.json` |

纯界面按钮点击（打开面板、切模式等）不会落进这些文件，这类数据要靠埋点。

## 用法

```bash
node tenant-usage-report.mjs --tenants <tenantRoot> --out <输出目录> [--since 2026-10-01] [--until 2026-10-21]
node tenant-usage-report.mjs --home <DSH_HOME> --name <标签> --out <输出目录>
node tenant-usage-report.mjs --tenants <tenantRoot> --json - --since-days 90
```

`--since` / `--until` 按北京时间的自然日计算，两端都包含。`--since-days N` 表示含今天在内的最近 N 天。`--out` / `--json` 不能放在被扫描的目录里面。`--home` / `--tenants` 指向的目录不存在时直接报错退出（状态码 2），不会给出全零报告。`--out` 输出：

- `summary.csv`：每个租户一行，列出各项总量和常用工具 Top5。
- `features-by-tenant.csv`：租户 × 类别 × 功能的次数和出错数，长表格式，可以直接在 Excel 里做透视表。
- `features-total.csv`：每个功能的总次数、出错数，以及有多少个租户用过。
- `daily.csv`：每个租户每天一行的各项计数。
- `report.json`：和 `--json` 的内容相同，带缩进。

`--json <文件|->` 只输出机器可读的报告（`version: 1`）；用 `-` 时写到标准输出，标准输出里不会有别的内容，进度信息走 stderr。主要字段：

- `tenants[].totals`：各项计数，外加 `activeDays`、`firstActive`、`lastActive`（毫秒时间戳）。
- `tenants[].features`：`[类别 id, 功能, 次数, 出错]`。类别 id 和中文名的对应关系见 `categories`，例如 `tool` 对应“工具”、`image2Model` 对应“Image2模型”。
- `tenants[].days[]`：`{ date, active, ...计数, features }`，日期按北京时间。
- `warnings`：最多 200 条，例如损坏的帧或行、缺少继承标记的分叉会话；总条数在 `warningCount`。

Baoluo Console 的“使用统计”页用的是这个脚本的副本（`console/app/scripts/tenant-usage-report.mjs`），改这里时要同步过去。

## 在服务机上跑

- **dsh-dev（:3080，单一 home）**：`--home C:\Users\AILAB\.dsh --name dsh-dev`，可以直接跑。
- **生产（:9090）**：租户目录是 `D:\hyk_sort\dsh-lan\tenants`（以网关 `gateway.config.yaml` 的 `tenants.root` 为准）。防护钩子会拦截我访问这个路径，所以要么用户在自己的终端里执行下面三步，要么用户先放行。脚本只读、单线程，扫二十几个租户只要几秒到几十秒，不需要停服务。

```powershell
scp D:\workspace\DeepSeek_Harness\.agents\skills\dsh-tenant-usage\scripts\tenant-usage-report.mjs AILAB@192.168.1.198:C:/Users/AILAB/tenant-usage-report.mjs
ssh AILAB@192.168.1.198 "chcp 65001 >nul && node C:\Users\AILAB\tenant-usage-report.mjs --tenants D:\hyk_sort\dsh-lan\tenants --out C:\Users\AILAB\tenant-usage-prod"
scp -r AILAB@192.168.1.198:C:/Users/AILAB/tenant-usage-prod D:\workspace\tenant-usage-prod
```

输出目录 `C:\Users\AILAB\tenant-usage-prod` 不在生产树里。如果结果里出现不是真实登录名的目录（比如模板），忽略即可。

## 解读注意

- “新建会话”按会话创建时间统计，包括打开后一句话没发的空会话；看实际使用量以“用户消息”为准。
- “工具出错”只统计 `tool/result.isError`，模型自己重试成功的也算一次出错。
- “模型”按对话轮次计，每轮取该轮使用的请求头模型。
- 商品套图的“失败”包括厂商侧的失败；失败原因要看 `product_jobs.json` 里每个任务的 `detail` / `result` 字段。
- `task.json` 的 `createdAt` 缺失或解析不出时间的剪辑任务，照常计入总量和功能表，但不落进 `daily.csv` / `days[]` 的任何一天，也不算活跃天，同时在 `warnings` 里点名；它不受 `--since` / `--until` 影响。所以租户总量可能比按天相加多出一两项。
