# Agent Note: Product inspection shares one Taobao browser

Status: implemented

English | [中文](2026-10-23-product-compliance-shared-taobao-browser.zh.md)

## Problem

The first product-compliance build gave every tenant its own persistent Chrome profile (`browserProfileDir`). Each tenant had to scan a Taobao QR code before its first check and again whenever its login expired. The account only ever reads public product pages, so the per-tenant isolation bought no protection for that chore. The same build exposed three intake routes at once (Taobao links, uploaded files, shared-drive folders) before any one of them had worked end to end.

## Decision

- **One logged-in Chrome per server.** A single Chrome runs on the Host machine with `--remote-debugging-port=9333` bound to `127.0.0.1` and its own user-data directory. On the AILAB server a log-on scheduled task, `dsh-taobao-chrome`, starts it, and its window stays on the desktop so anyone at the screen can scan.
- **Hosts connect over CDP.** `browserCdpUrl` (example overlay: `PRODUCT_COMPLIANCE_BROWSER_CDP_URL`) points the collector at that Chrome, and the config accepts only `http` or `ws` URLs on a loopback host. `TaobaoCollector.connectShared` uses `connectOverCDP` and the browser's default context. Each check opens its own tab, applies routing, the WebSocket guard and dialog handling to that page only, and closes only the tabs it opened. Stopping disconnects without killing Chrome, and logout clears cookies instead of deleting a profile. `browserProfileDir` remains the fallback when no shared Chrome is configured.
- **Login before a run.** The intake reads `account` first and enables 开始检测 only when signed in. Signing in uses its own lease (`loginOpen`, `loginFrame`, `loginInput`, `loginClose`) that is not tied to any report, and the QR code streams into the dialog.
- **Links only in this Beta.** `IntakePanel` takes an optional `sources` prop that defaults to `['links']`. The upload and shared-drive panels stay in code and tests, and enabling them is a prop change, because they produce the same report.

## Alternatives considered

- **A persistent profile per tenant.** Rejected: every tenant repeats the QR scan, and the separate logins protect nothing because the pages are public.
- **A fresh browser per check.** Rejected: it starts logged out, and Taobao serves login walls or captchas to anonymous sessions.
- **Shipping all three intake routes now.** Deferred: the link route had to work end to end first, and the other two only change how material is gathered.

## Consequences

- One account is a single point of failure. When it logs out, every tenant sees the login prompt until someone scans again, either from the dialog or on the server screen.
- Checks from all tenants share one Chrome process. Each holds its own tab, and the existing per-process control lease still serializes navigation.
- The AILAB server's Clash runs TUN fake-ip, which resolves every domain to `198.18.0.0/15`. The pinned public-address check would therefore block all Taobao traffic. `browserAllowFakeIp` (`PRODUCT_COMPLIANCE_ALLOW_FAKE_IP=1`) admits that range for allowed Taobao and Alibaba hosts only, and it is off by default.
- The same deployment uses DeepSeek for assessment, which must run with `visionDisableThinking`; otherwise thinking uses up the output budget and the assessment comes back empty.
- The [checklist report](../feature/2026-10-22-product-inspection-checklist-report.md) is unchanged by where the browser runs.
