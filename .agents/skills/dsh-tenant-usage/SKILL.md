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
```

`--since` / `--until` 按北京时间的自然日计算，两端都包含。`--out` 不能放在被扫描的目录里面。输出：

- `summary.csv`：每个租户一行，列出各项总量和常用工具 Top5。
- `features-by-tenant.csv`：租户 × 类别 × 功能的次数和出错数，长表格式，可以直接在 Excel 里做透视表。
- `features-total.csv`：每个功能的总次数、出错数，以及有多少个租户用过。
- `report.json`：完整数据，加上 warnings（损坏的帧或行、缺少继承标记的分叉会话）。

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
