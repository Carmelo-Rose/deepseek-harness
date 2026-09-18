# Agent Note: PDF.js runtime payload moved out of the client bundle

Status: implemented

English | [中文](2026-09-17-pdfjs-payload-lazy-delivery.zh.md)

## Problem

The PDF renderer's Worker source and decoder files (cmaps, standard fonts, and the wasm decoders PDF.js 6 requests through `BinaryDataFactory`) were inlined into `lib/client.js` as base64 at build time. Every Web client downloaded roughly 6 MB of that data at boot, whether or not it ever opened a PDF, and regenerating it on every bundle edit made the artifact both large and slow to produce.

## Decision

The `ui-sidebar-documentpreview` lib build now emits the data as one artifact, `lib/pdf-payload.json`, beside its Node half; the built-in client bundle no longer carries it.

- **Artifact.** The lib tsdown config serialises `workerSource` (exact `pdf.worker.min.mjs`), `assets` (the three `BinaryDataFactory` kinds mapped to their files), and `notices` (the named PDF.js license text) into `lib/pdf-payload.json`, registering every read file as a build watch dependency. The client bundle keeps its commented PDF.js license banner, and the payload carries the same terms, because both artifacts expose PDF.js content.
- **Host half.** The node half reads the artifact once when it loads and registers one exact route, `/dsh-documentpreview/pdf-payload.json`, under `ctx.webServer`, answering every request from those bytes. A load that finds the artifact unreadable fails loud with a build instruction instead of registering a route the browser cannot act on. `GET` and `HEAD` answer; other methods return `405`.
- **Browser half.** The first PDF open fetches the payload from that route once per page, sharing one request across concurrent opens and caching the parsed result; later opens reuse it. Worker startup, and therefore PDF.js loading, waits on the payload. An abort that precedes the request builds neither Worker nor Blob.

The artifact comes from the same lib build that emits `lib/index.js`, so a Host half that loads necessarily has it; only a hand-edited `lib` tree triggers the fail-loud branch.

## Alternatives considered

**Keep the bytes inlined in `lib/client.js`.** This is the previous behavior. It forced every Web client to download PDF decoding assets at boot and coupled asset size to every bundle edit, for a viewer most tabs never open.

**Lazy-inline by dynamic import of a separate JS chunk.** This splits the code from the data and still requires module-graph plumbing for base64 payloads; the Host route already exists for other preview assets and serves the single JSON artifact directly.

**Serve the PDF.js CDN resources over the network.** This retains the previous no-network-fallback invariant: resources stay local and matching the installed worker version, with no runtime dependency on a third-party origin.

## Consequences

Opening a PDF now costs one same-origin request on first use instead of a boot-time transfer of the decoder data; closing the bundle shrinks `lib/client.js`. The trade-off is the new Host route and a build step that must emit `lib/pdf-payload.json` into `package.json` `files` for installed consumers. The artifact carries the license terms because the worker source travels in it.
