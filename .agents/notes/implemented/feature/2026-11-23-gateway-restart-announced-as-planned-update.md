# Agent Note: Gateway restart is announced to users as a planned update

Status: implemented

English | [中文](2026-11-23-gateway-restart-announced-as-planned-update.zh.md)

## Problem

Restarting the gateway drops every browser WebSocket at the same moment. Before this change the only signal was a small "reconnecting" pill in the sidebar's lower corner, and it appeared only while the sidebar was expanded. The same wording covered a planned restart, a network loss, and a real fault. A user could not tell an update from a bug, so they refreshed the page or resent messages while the gateway was coming back.

## Decision

In plain terms: the gateway tells each open browser before it goes down, and the client shows a banner that says the system is updating. An unannounced drop still looks like an ordinary connection problem.

### Gateway announcement

The gateway writes a raw RFC 6455 close frame with code 1012 ("Service Restart") and reason `restarting` onto every proxied browser socket. It unpipes the upstream first, so the frame cannot land in the middle of another frame.

Three triggers send the frame:

- a tenant restart from the admin console;
- a gateway `SIGINT` or `SIGTERM`, followed by a 250 ms delay before exit;
- a new admin endpoint, `POST /__gw/admin/api/announce-restart`, which is admin-only and exempt from `If-Match`. The Console calls it before it stops or restarts the gateway project.

The gateway project is stopped with `taskkill /F /T`, which runs no signal handler. The announcement therefore has to come from the Console before the kill. The Console waits 0.8 s only when at least one browser was told. The call is best effort with a 3 s timeout and never blocks the restart.

### Client classification

`RemoteStreamCarrierError` gains `serviceRestart: boolean`, which is `true` when the close code is 1012. The constant `REMOTE_STREAM_SERVICE_RESTART_CLOSE_CODE` lives in `packages/api/gateway/src/stream-protocol.ts`.

`ConnectionController` in `packages/client/connection` reads the flag by property name. This is duck typing, so the connection package does not need a value import from the gateway package. An announced drop enters a new sticky `ConnectionState` value, `'restarting'`. The state persists through failed retries until the connection reaches `connected`.

A drop without the announcement stays `connecting`. An unannounced fault is never presented as an update.

### Banner

`RestartBanner` (`packages/client/ui-settings-general/src/client/RestartBanner.tsx` with `RestartBanner.module.css`) is registered in the `shell.overlay` slot, so it shows even when the sidebar is collapsed. It has three phases:

- `restarting`: a spinner, the text "系统正在更新", a bottom shimmer line, and copy that says the update usually takes under a minute, no refresh is needed, and typed input is kept;
- `slow`: after 60 s the banner turns amber and shows a retry button that calls `reconnect`;
- `recovered`: the banner turns green for 2 s, then fades out over 200 ms.

The banner has `role="status"`. Under `prefers-reduced-motion` its animations are removed. Its strings exist in all 8 locales. `ChatFlow` and `DesktopUpdateIndicator` treat `restarting` as connection trouble.

### Deployment shape

The feature needs two releases. The DSH runtime in this repository carries the client and gateway-package changes. The companion changes live in the separate `baoluo-console` repository: `gateway/src/ws-close.ts`, `supervisor.ts`, `proxy.ts`, `admin-routes.ts`, and `bin.ts`, plus `console/app/routes/api.py` and `baoluo_routes.py`. They ship as a new gateway release and a Console redeploy. Until both are live, no 1012 frame is sent, the banner never appears, and users see the old pill.

## Alternatives considered

**Client-only heuristic: a drop means an update.** The client cannot distinguish a restart from an outage. This rule would label real faults as updates, which is the exact confusion this change removes.

**An application-level "server restarting" message instead of a close code.** The gateway is a raw byte pipe and does not understand the application protocol, so it would need to parse that protocol. A custom message is also not a standard signal. Close code 1012 is defined by RFC 6455 and needs no application-level parsing.

**A full-screen blocking overlay.** It would block pages that do not depend on the server. A top banner informs the user without taking control away from them.

**Debounce only, hiding short drops.** Debounce cannot tell a planned restart from a short network blip. The announcement answers that question directly, so debounce is kept only as the 60 s `slow` fallback.

**A countdown or estimated time remaining.** The gateway cannot compute a real ETA, so the banner shows no numbers.

## Consequences

Users see a named, expected state for planned restarts, and an unannounced fault keeps its existing label. The announcement costs one admin call from the Console and a 0.8 s wait, only when a browser was told.

The cross-package contract is the property name `serviceRestart` and the close code 1012. Renaming either one in only one package silently removes the banner, because the client then sees an ordinary drop. The duck-typed read was chosen to avoid a value import, and this coupling is the price.

Known gaps:

- The composer's send-button disabled hint is not built.
- The banner does not say what happens to a job that is running during the restart. This behaviour is unverified.
- A pre-announced maintenance schedule is not built.
- On narrow screens an open sidebar drawer covers the left half of the banner.
- If the close frame ever corrupts the stream, the browser closes the socket with 1002 and the client falls back to plain `connecting`.

## Verification

The verification run on 2026-11-23 covered these checks:

- unit specs in `packages/client/connection/tests/connection-restart.client.spec.ts` and `packages/client/ui-settings-general/tests/restart-banner.client.spec.tsx`;
- the full `pnpm run build:lib:client` typecheck and bundle;
- a real-browser run against a stand-in gateway that sends a 1012 frame. It covered the banner, the 60 s `slow` phase, the retry button, recovery, a dark-mode check, and a 375 px width. An unannounced drop showed no banner.

The browser run did not cover a real gateway restart from the Console.

## Related decisions

The [Session history and Remote event transport decision](../../archived/architecture/2026-08-18-session-history-and-event-transport.md) owns `ConnectionController` retry scheduling and the rule that only `RemoteStreamCarrierError` permits retry. This note adds the `restarting` state and the `serviceRestart` flag on top of that retry path.

The [Remote duplex stream decision](../architecture/2026-09-19-remote-duplex-stream.md) owns the `RemoteStreamCarrierError` contract when a carrier is lost. This note extends that error with the `serviceRestart` flag and leaves its meaning unchanged.
