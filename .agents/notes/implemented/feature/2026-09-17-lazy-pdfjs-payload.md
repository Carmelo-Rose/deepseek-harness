# Agent Note: Defer PDF.js worker payload from the homepage combo

Status: implemented

English | [中文](2026-09-17-lazy-pdfjs-payload.zh.md)

## Problem

Every Web homepage refresh downloaded and compiled the PDF.js worker, fonts, and image decoders inside `@deepseek-ai/dsh-client-ui-sidebar-documentpreview`'s `lib/client.js`. Those bytes were several megabytes of the `/plugins/??…` combo even when the page never opened a PDF, so first paint waited on a renderer the session might not use. Client bundles are a single CJS factory, so a dynamic `import()` cannot split that download.

## Decision

The client bundle no longer inlines the worker or decoder files. tsdown writes `lib/pdf-payload.json` next to `lib/client.js`. The host half registers exact `GET /dsh-documentpreview/pdf-payload.json` and serves that artifact. `loadPdfPayload()` fetches it once per page on first PDF open, then constructs the module Worker Blob and `BinaryDataFactory` from the parsed JSON. Version matching stays package-local: the JSON is emitted from the same `pdfjs-dist` install as the PDF.js runtime. PDF.js licenses remain as comments on `lib/client.js`. The [document-preview operations note](../../archived/architecture/2026-09-08-document-preview-operations.md) owns preview loading policy; this note owns why those bytes are not in the combo.

## Alternatives considered

**Keep inlining into `lib/client.js`.** Preserves a single artifact and zero extra requests, but every homepage pays the PDF.js parse cost. That is the regression this change removes.

**`import()` a second client chunk.** The shipped client factory is one CJS `lib/client.js` with no extra `entryFileNames`, so a dynamic import does not produce a separately downloaded file.

**Load worker and fonts from a PDF.js CDN.** Breaks the version-matched, no-network-fallback rule already recorded for Preview.

## Consequences

Homepage combo size drops by the payload. The first PDF open pays one same-origin JSON fetch (gzip-compressible worker source, poorly compressible base64 fonts). A process whose client bundle has not written `lib/pdf-payload.json` answers `503` on that route until rebuild. Gateway tenants inherit the route through ordinary reverse-proxy of the tenant `webServer`; Connection auth is not required because the bytes were already public in the combo.
