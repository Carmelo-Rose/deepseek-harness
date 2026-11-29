# 罗盘

[English](luopan.md) | 中文

罗盘读取外部采集端的 compass.db 用于商品排名监控：`tool-luopan` 的榜单与异动工具、`luopan-report` 投递插件（把一个冻结的采集批次折叠进租户的每日报告 Session），以及把所有报告读取绑定到所属 Session 的 `luopanReportAccess` 授权服务。采集端在 harness 之外；本页记录读取返回的持久化形态与访问契约。包 [README](../../packages/experimental/tool-luopan/README.zh.md) 拥有面向模型的行为说明。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxluopanpicksaccess--luopanpicksaccess"></a>

### `ctx.luopanPicksAccess` — `LuopanPicksAccess`

A mounted grant permits the tenant to use published recommendations.

Source: [`packages/experimental/luopan-report/src/picks-access.ts`](../../packages/experimental/luopan-report/src/picks-access.ts)

<a id="ctxluopanreportaccess--luopanreportaccess"></a>

### `ctx.luopanReportAccess` — `LuopanReportAccess`

Host provider resolves reports only within the caller's Session.

```ts cordis-catalog
/**
 * Authorize one published report without creating a missing Session.
 * @param sessionId - caller's Session identity.
 * @param reportId - published card sequence.
 * @returns frozen coordinates; rejects unknown or unauthorized reports.
 */
resolve(sessionId: SessionId, reportId: string): Promise<AuthorizedLuopanReport>
```

Types: [SessionId](core.zh.md)

Source: [`packages/experimental/tool-luopan/src/report-access.ts`](../../packages/experimental/tool-luopan/src/report-access.ts)
<!-- END GENERATED cordis-surface -->