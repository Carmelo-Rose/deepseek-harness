# Agent Note: PDF.js 运行时负载移出客户端 bundle

Status: implemented

[English](2026-09-17-pdfjs-payload-lazy-delivery.md) | 中文

## 问题

PDF 渲染器的 Worker 源码与解码器文件（cmaps、标准字体，以及 PDF.js 6 经 `BinaryDataFactory` 请求的 wasm 解码器）在构建时以 base64 内联进 `lib/client.js`。每个 Web 客户端启动时都要下载约 6 MB 这类数据——无论是否打开过 PDF——而且每次改动 bundle 都重新生成，令产物既大又慢。

## 决策

`ui-sidebar-documentpreview` 的 lib 构建现将这些数据作为单独产物 `lib/pdf-payload.json`，发出在其 Node 半边旁；内置客户端 bundle 不再携带它们。

- **产物。** lib tsdown 配置把 `workerSource`（精确的 `pdf.worker.min.mjs`）、`assets`（三种 `BinaryDataFactory` kind 到各自文件的映射）和 `notices`（带文件名的 PDF.js 许可证文本）序列化为 `lib/pdf-payload.json`，并把每个被读取的文件注册为构建 watch 依赖。客户端 bundle 保留带注释的 PDF.js 许可证 banner，负载也携带同一套条款，因为两者的内容都来自 PDF.js。
- **Host 半边。** node 半边加载时读取一次该产物，并在 `ctx.webServer` 下注册一条精确路由 `/dsh-documentpreview/pdf-payload.json`，用这份字节响应每个请求。加载时发现产物不可读会带上构建说明快速报错，而不是注册一条浏览器无法生效的路由。`GET` 与 `HEAD` 响应，其它方法返回 `405`。
- **浏览器半边。** 首次打开 PDF 时从该路由每页获取一次负载，并发打开共享同一个请求，并缓存解析结果；后续打开复用。Worker 启动（从而 PDF.js 加载）会等待负载。先于请求发生的 abort 既不会构建 Worker 也不会构建 Blob。

该产物来自发出 `lib/index.js` 的同一个 lib 构建，因此能加载的 Host 半边必然带它；只有手工改过的 `lib` 树才会触发快速报错分支。

## 考虑过的替代方案

**把字节保留在内联的 `lib/client.js` 中。** 这是此前行为。它迫使每个 Web 客户端启动时下载 PDF 解码资源，并把产物大小与每次 bundle 编辑耦合，而大多数 tab 从不打开查看器。

**用单独 JS chunk 的动态导入做惰性内联。** 这会把代码和数据分开，但仍需为 base64 负载接入模块图管线；Host 路由已经为其它预览资源存在，直接提供单个 JSON 产物即可。

**从网络加载 PDF.js CDN 资源。** 这会放弃「无网络回退」这一既有不变式：资源应当本地化、与安装的 worker 版本一致，且运行时不依赖第三方源。

## 后果

打开 PDF 现在需要首次使用时发一次同源请求，取代启动时传输解码器数据；关闭 bundle 会缩小 `lib/client.js`。代价是新的 Host 路由，以及一个必须把 `lib/pdf-payload.json` 写进 `package.json` 的 `files`（供安装后的消费者使用）的构建步骤。产物携带许可证条款，因为 worker 源码就在其中。
