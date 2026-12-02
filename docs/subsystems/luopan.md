# Luopan

English | [中文](luopan.zh.md)

Luopan reads the external collector's compass.db for product rank monitoring: the `tool-luopan` board and event tools, the `luopan-report` delivery plugin that folds one frozen collector batch into the tenant's daily report Session, and the `luopanReportAccess` authorization service that binds every report read to the owning Session. The collector stays outside the harness; this page records the durable shapes the reads return and the access contract. The package [README](../../packages/experimental/tool-luopan/README.md) owns the model-facing behavior.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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

Types: [SessionId](core.md)

Source: [`packages/experimental/tool-luopan/src/report-access.ts`](../../packages/experimental/tool-luopan/src/report-access.ts)
<!-- END GENERATED cordis-surface -->