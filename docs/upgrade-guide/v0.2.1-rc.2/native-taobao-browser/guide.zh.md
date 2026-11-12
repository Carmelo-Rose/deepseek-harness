---
kind: upgrade-guide
description: "共享淘宝 Chrome 需要通过回环 CONNECT 隧道完成原生 HTTPS 采集。"
---

# 共享淘宝 Chrome 需要 CONNECT 代理

[English](guide.md) | 中文

## 变更

淘宝采集使用 Chrome 原生 HTTPS，不再由 Node 重放 HTTP 请求。使用 `browserCdpUrl` 的共享 Chrome 部署必须配置 `browserTunnelUrl`，并以相同代理启动 Chrome。共享浏览器未配置隧道时拒绝加载；代理被绕过或不可用时拒绝登录和商品导航。私有持久化浏览器自动拥有自己的隧道。上传素材和已保存报告的格式不变。

## 迁移

1. 使用[隧道覆盖层](../../../../apps/cli/config/examples/product-compliance-tunnel.cordis.yml)启动且只启动一个常驻管理 Host。将 `PRODUCT_COMPLIANCE_BROWSER_TUNNEL_PORT` 设为可用的固定端口；需要时在该 Host 配置 `PRODUCT_COMPLIANCE_DNS_SERVERS` 和 `PRODUCT_COMPLIANCE_ALLOW_FAKE_IP`。该覆盖层自身挂载检测服务，不要在同一 Host 叠加普通商品违禁检测覆盖层。从仓库启动开发实例的示例如下：

```powershell
$env:PRODUCT_COMPLIANCE_BROWSER_TUNNEL_PORT = '9334'
pnpm dsh web --patch apps/cli/config/examples/product-compliance-tunnel.cordis.yml --no-open
```

2. 停止专用共享 Chrome，使用原有专用配置目录重新启动，并添加下列代理参数。将示例路径替换为实际目录，以保留登录状态。DevTools 地址继续限制在回环接口。不要安装代理证书或关闭 HTTPS 证书校验。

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

3. 在各租户 Host 的环境中，保留原有 `PRODUCT_COMPLIANCE_BROWSER_CDP_URL`，并设置 `PRODUCT_COMPLIANCE_BROWSER_TUNNEL_URL=http://127.0.0.1:9334`。使用更新后的[检测覆盖层](../../../../apps/cli/config/examples/product-compliance.cordis.yml)重启租户 Host。对应的配置键是使用方的 `browserTunnelUrl` 和唯一监听器拥有方的 `browserTunnelListenPort`。
4. 确认管理 Host 记录了监听 URL，再打开检测登录窗口，确认页面可加载。检测一个获授权的样例，核对已保存证据中的标题、主图、SKU 和详情。代理错误需要修正隧道或 Chrome 配置，不要退回直接联网。保持管理 Host 运行，停止共享隧道前先停止租户采集。Chrome 原生网络请求不能保证不再触发淘宝账号验证。
