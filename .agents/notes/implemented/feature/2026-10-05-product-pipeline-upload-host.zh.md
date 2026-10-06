# Agent Note：商品套图上传 Host

状态：已实现

[English](2026-10-05-product-pipeline-upload-host.md) | 中文

## 问题

Web 媒体插件里只剩商品套图还离不开局域网。其余插件已进公共 web-app bundle，可以跑在云端 `dsh web` 上。[内核](2026-08-22-product-pipeline-kernel.zh.md)从 `sourceRoot` 读原图、往 `detailRoot` 发布，两者都是共享 NAS（`\\192.168.1.99\picture`）上的路径。结果只以这个路径交给操作者，即 [`成品目录` 围栏](2026-09-19-product-set-output-directory-copy.zh.md)。云端 Host 既读不到原图，也交不出成品。

GPU 步骤是另一项依赖：ComfyUI WhiteField（`192.168.1.198:8188`）和 Toolbox `product_cutout` 网关（`:8100`）。两者本来就是"上传、提交、轮询、下载"的 HTTP 接口，能否接通只是网络问题。

## 决定

内核的生成、发布与恢复路径保持不变，由上传 Host 从浏览器填出同样的目录结构。

- **`uploadFolder`。** 内核新增 Config 字段，取值必须是 `browseFolders` 之一，否则插件加载失败。设置后，上传的原图落在 `<sourceRoot>/<uploadFolder>/<货号>/原图/`。`listCandidates`、`resolveRunFolders`、`flat` 布局、参数历史与 `.dsh-images` 恢复都把它当普通商品目录。`maxUploadBytes`（50 MiB）限制单张，`maxUploadFiles`（60）限制一批。
- **分批上传。** 只有设置了 `uploadFolder`，才在 Connection Fetch 注册表上挂 `POST /api/product-pipeline/upload`。
  - 每个请求把一张 JPG/JPEG/PNG 流式写入隐藏目录 `<货号>/.upload-<uploadId>/`。
  - 超限文件以 413 截断，不留半截文件。
  - `commitUpload` Remote 先校验批次：不能为空、不能超过 `maxUploadFiles`、不能有两个同 stem 的文件。随后通过现有 `atomicPublish` 把批次整体换成 `原图/`，所以重新上传是整套替换原图。
  - 本 Host 内有 run 正在读该源目录时，`commitUpload` 拒绝；`run` 按源目录计数在飞的 run。
  - `discardUpload` 丢弃失败的批次。
- **下载。** 每个带 Connection 的 Host 都挂 `GET|HEAD /api/product-pipeline/download?relativePath=`。
  - 它通过与 `run` 相同的映射解析输出目录（`resolveOutputFolder`，从 `resolveRunFolders` 拆出）。
  - 把顶层文件以及 `主图/`、`SKU/`、`images/` 用 fflate 不压缩 ZIP 流式返回，客户端读取后才继续读文件。
  - 隐藏条目一律跳过，所以 `.dsh-images`、发布暂存和 `.dsh-template.json` 都留在 Host 上；临时的 `*.backup-*` 兄弟目录不在打包目录清单里。
  - 错误只给校验原因，不给 Host 路径。
- **能力与交付方式。**
  - `capabilities` Remote 返回文档相对的下载路由；开启上传时还返回上传路由、目录与上限。路由字符串只由 Host 定义。
  - 内核暴露 `delivery`（`path` | `download`）和 `downloadHref(relativePath)`。在 `download` Host 上，`product_set` 用一行 `成品下载：[<货号>.zip](…)` 取代 `成品目录` 围栏，描述也改为要求模型转述这一行。路径 Host 的描述与输出保持原样。
- **面板。**
  - chip 每个页面读取一次 `capabilities`。
  - 有输出的货号都带「下载成品」链接。
  - 上传目录的货号列表顶部出现上传框：填货号，选图片或整个商品文件夹。选文件夹时只保留其中 `原图/` 的图片，文件夹名自动作为货号。上传框用同一个批次 id 上传（非安全来源下退回 `getRandomValues` 生成 UUID），提交后刷新列表并选中该货号。
  - 批次上传期间面板不可关闭。
  - 无法回答 `capabilities` 的 Host 保持仅共享盘的面板。
- **部署。** [`product-pipeline-cloud.cordis.yml`](../../../../examples/web-cordis/product-pipeline-cloud.cordis.yml) 只组合商品套图三件套与 `tool-jobs`，以 `上传/商品` 同时作为浏览目录与上传目录，输出为 `flat`。配套的 [env 示例](../../../../examples/web-cordis/product-pipeline-cloud.env.example)经 `127.0.0.1:18188/18100` 访问 ComfyUI 与网关：GPU 机用 frpc 主动外连，云端 frps 只把转发端口绑在回环地址，两个服务都不暴露到公网。

## 考虑过的方案

- **用会话附件做输入输出。** 本轮不采用。每一页都要串起按会话的回执和 `tool/result.meta`；内核还要在 `sourceRoot` 之外再开一条不依赖目录的输入路径，而参数历史与恢复都以目录为键。
- **NAS↔对象存储同步服务。** 不采用。它多一个常驻的局域网进程，还带来一致性问题，而操作者真正要的是"传一个商品、下载一套图"。
- **云端 GPU，或用托管 API 替换 WhiteField。** 延后。WhiteField 自定义节点和标定质检门槛只在 AILAB 的 ComfyUI 上。

## 影响

- 局域网 Host 只多了 ZIP 链接，其余不变；路径 Host 上 `product_set` 的描述与任务输出逐字节不变。
- 上传 Host 的所有操作者共用一个 `uploadFolder`，与现在共用 NAS 一样；上传和成品都不会自动清理。
- 「WhiteField 先等抠图让路」的 GPU 锁只在单个进程内。局域网 Host 和经隧道的云端 Host 共用同一张 2080 Ti 时可能重叠；若真出现，后续在网关侧加锁。
- 上传到 GPU 的速度受 GPU 机隧道带宽限制。

## 测试

- `product-pipeline/tests/upload.spec.ts` 覆盖：
  - 文件名、货号与批次 id 校验；
  - 413 截断；
  - 原子替换，以及保持 `原图/` 不动的各种拒绝；
  - 丢弃批次；
  - 批次目录不进候选列表；
  - 路由状态码。
- `download.spec.ts` 覆盖压缩包内容与排除项、HEAD、404、400 以及 RFC 6266 文件名。
- `product-pipeline-remote.spec.ts` 覆盖：
  - Remote 方法列表；
  - 两类 Host 上的 `capabilities`、`delivery` 与 `downloadHref`；
  - 提交后成为可列出的商品；
  - run 占用源目录时的拒绝；
  - 加载时的 `uploadFolder` 校验。
- `tool.spec.ts` 覆盖上传 Host 的描述与「成品下载」一行。
- `ui-product-pipeline` 客户端测试覆盖：
  - 上传框流程（过滤、阻塞原因、进度、刷新并选中、失败）；
  - 共享盘 Host 上的下载链接；
  - 辅助函数（文件夹范围、UUID 回退、批次协议及其丢弃路径）。
