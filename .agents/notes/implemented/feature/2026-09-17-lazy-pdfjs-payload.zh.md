# Agent Note: 把 PDF.js worker 载荷移出首页 combo

Status: implemented

[English](2026-09-17-lazy-pdfjs-payload.md) | 中文

## 问题

每次刷新 Web 首页都会下载并编译 `@deepseek-ai/dsh-client-ui-sidebar-documentpreview` 的 `lib/client.js` 里内联的 PDF.js worker、字体与图像解码器。这些字节占 `/plugins/??…` combo 数兆，即使页面从未打开 PDF，首次绘制也要等待一个会话可能用不到的渲染器。Client bundle 是单一 CJS factory，动态 `import()` 拆不出另一次下载。

## 决策

client bundle 不再内联 worker 或解码文件。tsdown 在 `lib/client.js` 旁写出 `lib/pdf-payload.json`。Host half 注册精确路由 `GET /dsh-documentpreview/pdf-payload.json` 并提供该产物。`loadPdfPayload()` 在首次打开 PDF 时每页拉取一次，再从解析后的 JSON 构造 module Worker Blob 与 `BinaryDataFactory`。版本匹配仍留在包内：JSON 与 PDF.js 运行时来自同一份 `pdfjs-dist`。PDF.js 许可声明仍作为注释留在 `lib/client.js`。[文档预览操作说明](../../archived/architecture/2026-09-08-document-preview-operations.md) 负责预览加载策略；本说明负责这些字节不进入 combo 的原因。

## 考虑过的替代方案

**继续内联进 `lib/client.js`。** 保持单一产物、零额外请求，但每个首页都要支付 PDF.js 解析成本。这正是本次要去掉的回归。

**用 `import()` 再切一块 client chunk。** 已发布的 client factory 是单一 CJS `lib/client.js`，没有额外 `entryFileNames`，动态 import 不会产生可单独下载的文件。

**从 PDF.js CDN 加载 worker 与字体。** 破坏 Preview 已记录的版本匹配、禁止网络回退规则。

## 影响

首页 combo 体积下降，降幅等于该载荷。首次打开 PDF 多一次同源 JSON 拉取（worker 源码可 gzip，base64 字体几乎不能）。尚未写出 `lib/pdf-payload.json` 的进程在该路由上返回 `503`，直到重新打包。网关租户经普通反代打到租户 `webServer` 即可继承该路由；这些字节原先就在 combo 里公开，不要求 Connection 认证。
