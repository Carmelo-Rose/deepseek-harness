---
description: "为单台 DSH 服务机提供可选的公共目录和租户 SQLite 查询能力。"
kind: "package-reference"
---

# @deepseek-ai/dsh-unified-storage

[English](README.md) | 中文

## 概述

公共实例发布只读 SQLite 目录，统一连接 Redis。租户实例为素材库和[商品套图](../../media/product-pipeline/README.zh.md)挂载 `ctx.storage.form('query')` 和 `ctx.unifiedStorage`。两者都需显式启用。配置步骤见[部署指南](../../../docs/user/unified-storage.zh.md)。

## 目录

- [使用方法](#use-this-package)
- [实现方式](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制和后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用方法

网关为每个租户进程提供独立的账号实例标识。在服务端策略中配置共享和私有目录。缺少授权、策略不可读或来源类型不匹配时，服务拒绝读取。只有明确登记的私有目录才会从目录查询返回 `undefined`，让业务插件读取本地文件。公共查询失败时禁止回退到本地目录。

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-unified-storage'

async function firstPage(ctx: Context, sourceRoot: string): Promise<void> {
  const page = await ctx.get('unifiedStorage')?.products(sourceRoot, { query: '23', limit: 80 })
  void page
}
```

翻页时原样传回游标，保持筛选条件一致。权限变化或发布新版本后，从第一页重新读取。仅凭记录路径无法取得文件访问权。提供文件或执行任务前，业务插件必须复核配置目录、路径包含关系、实际文件和当前业务权限。

<a id="understand-the-implementation"></a>

## 实现方式

[发布服务](src/publisher.ts)单独构建并核对新版本，成功后替换版本指针。[工作线程](src/worker.ts)为相邻的两个字符建立索引，复核原文是否包含搜索词，按目录内的稳定顺序区分相同时间的记录。文件变更可以只扫描受影响的分支，定期校准补齐漏报。上一版目录仍可供读取。

共享盘不支持目录变更通知时，运行概览会显示降级。发布服务在 `retrySeconds` 秒后重试监听，并继续按 `reconcileSeconds` 设定的间隔定期扫描。需要立即看到变更时，可以手动刷新。

发布服务允许复用时，每个租户最多保留 4 页公共元数据，序列化后合计不超过 128 KiB，有效期为 1 秒。每次读取都会核对当前授权、凭据和已发布版本。清理 Redis 后，进程内的副本最多还能使用 1 秒。Redis 统计不包含进程内命中。

[租户服务](src/tenant.ts)在读取前后复核策略。Redis 使用摘要作为键，按额度和有效期保存查询页。只有公共实例能写入公共分区。私有缓存同时绑定租户、权限策略和数据集已提交的版本。缓存故障时仍可读取权威数据。[管理状态](src/control.ts)和[旧存储写入历史](src/journal.ts)分别保存在持久数据库中。JSON 写入结果不明时暂停该单元，重新打开后根据实际文件核对。

视频封面和时长文件共用租户的[预览缓存](src/preview-files.ts)额度。存储管理页统计和清理这两类文件。

共享媒体索引在扫描时记录设备、文件编号、大小和修改及状态变更时间的摘要。旧版索引在重建前仍可读取，下一次媒体扫描将生成带文件版本的独立快照。

商品原图清单只会在请求某个目录时，通过负责校验当前路径和文件的业务回调加载。租户最多缓存 128 份清单或 1 MiB，保留 10 秒；缓存键绑定当前授权、租户凭据、绝对目录和调用方提供的目录身份。目录身份变化会立即使缓存失效。发现文件版本不匹配时，服务会清除对应目录的缓存清单，阻止旧扫描回填。手动刷新会跳过缓存，较早启动的读取不能覆盖刷新后的结果。显式私有目录不会调用该回调，业务插件可在本机读取。业务插件仍须在每次读取文件时重新授权。较短的有效期用于限制文件通知延迟时清单过期；该缓存不会批量扫描来源目录。

商品来源可用 `productFolders` 限定索引范围。列表至少包含一条以正斜杠分隔的相对路径。全量扫描和增量刷新都跳过无关目录。更改列表后重新建立索引。

每个租户在内存中最多保留一份不超过 1 MiB 的公共模板目录。复用前重新核对权限和发布版本，租户名称覆盖和使用次数不写入公共缓存。

<a id="model-experience"></a>

## 模型体验

无模型可见效果：服务只发布目录并提供主机侧查询，不注册工具、提示词、会话事件或模型消息。

#### KV 缓存影响

与实时请求无关：目录发布和租户查询页留在主机侧，不会进入提供方请求前缀。

<a id="known-limitations-and-deferred-work"></a>

## 已知限制和后续工作

以下限制说明本包无法代劳的职责，属于当前约束，不是待办清单。

- **每个账号只运行一个发布实例** — 部署方须保证文件系统隔离，且只有一处可信写入进程。
- **缓存按估算记账且以进程为界** — 每条记录含固定额外开销，Redis 统计不含进程内命中，概览耗时计数不是基准测试结果。
- **切换证据不在本包内** — 容量规划、故障恢复和生产迁移需要单独的运维验证。

<a id="dev-note"></a>

### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
