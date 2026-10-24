---
kind: upgrade-guide
description: "Shared Taobao Chrome requires a loopback CONNECT tunnel for native HTTPS capture."
---

# Shared Taobao Chrome requires a CONNECT proxy

English | [中文](guide.zh.md)

## Change

Taobao capture uses Chrome-native HTTPS instead of Node HTTP replay. Shared Chrome installations using `browserCdpUrl` must configure `browserTunnelUrl` and start Chrome with the same proxy. A shared-browser configuration without a tunnel is rejected at load; a bypassed or unavailable proxy blocks login and product navigation. Private persistent browsers automatically own their tunnel. Uploaded-material and saved-report formats are unchanged.

## Migration

1. Start exactly one long-running management Host with the [tunnel overlay](../../../../apps/cli/config/examples/product-compliance-tunnel.cordis.yml). Set `PRODUCT_COMPLIANCE_BROWSER_TUNNEL_PORT` to an available fixed port; configure `PRODUCT_COMPLIANCE_DNS_SERVERS` and `PRODUCT_COMPLIANCE_ALLOW_FAKE_IP` on this Host if needed. This overlay mounts the inspection service itself; do not also mount the ordinary product-compliance overlay in that Host. From the repository, one development startup example is:

```powershell
$env:PRODUCT_COMPLIANCE_BROWSER_TUNNEL_PORT = '9334'
pnpm dsh web --patch apps/cli/config/examples/product-compliance-tunnel.cordis.yml --no-open
```

2. Stop the dedicated shared Chrome and restart it with the same existing dedicated profile, adding the proxy flags below. Replace the example profile path with its actual directory to retain login state. Keep its DevTools endpoint restricted to loopback. Do not install a proxy certificate or disable HTTPS certificate validation.

```powershell
& 'C:\Program Files\Google\Chrome\Application\chrome.exe' `
  --user-data-dir='D:\dsh-data\taobao-browser' `
  --remote-debugging-port=9333 `
  --proxy-server='http://127.0.0.1:9334' `
  --proxy-bypass-list='<-loopback>' `
  --force-webrtc-ip-handling-policy=disable_non_proxied_udp `
  --dns-prefetch-disable `
  --disable-quic
```

3. In each tenant Host’s environment, set `PRODUCT_COMPLIANCE_BROWSER_TUNNEL_URL=http://127.0.0.1:9334` alongside its existing `PRODUCT_COMPLIANCE_BROWSER_CDP_URL`. Restart tenant Hosts with the updated [inspection overlay](../../../../apps/cli/config/examples/product-compliance.cordis.yml). The equivalent configuration keys are `browserTunnelUrl` on consumers and `browserTunnelListenPort` on the one listener owner.
4. Confirm the management Host logs its listening URL, then open the inspection login window and verify that it can load. Inspect an authorized sample and verify title, main images, SKU and details in the retained evidence. A proxy error requires correcting the tunnel or Chrome configuration; do not fall back to direct networking. Keep the management Host running and stop tenant collection before stopping the shared tunnel. Chrome-native networking does not guarantee freedom from Taobao account verification.
