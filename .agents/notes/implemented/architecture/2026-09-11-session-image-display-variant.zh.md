# Agent Note: 会话图片按展示版本或原始版本读取

Status: implemented

[English](2026-09-11-session-image-display-variant.md) | 中文

## Problem

Client 里每一处显示会话图片的地方，都会按完整分辨率读取已存图片，而不管它即将被画成多大。消息缩略图是 64px 方块，画廊图块装在 200×240 的盒子里，队列缩略图更小；而它们背后一张生成的 2048×4096 图片有几十兆字节。

这上面还叠了三个放大因素：

- **没有视口门控。** `GalleryImage` 与 `MessageImage` 在挂载 effect 里就发起读取。transcript 会保留它加载过的每一条消息，因此打开一个满是图片的会话会一次性请求全部图片，包括远在屏幕下方的那些。
- **base64 上线传输，再逐字符解码。** `session.attachment` 以 base64 应答，比字节本身大三分之一，而 Client 用 `Uint8Array.from(binary, char => char.charCodeAt(0))` 把它还原成字节——每个字节一次回调，跑在主线程上，一张 20 MB 的图就是两千万次。之后在交给 `Blob` 之前还要再拷贝一遍结果。
- **没有驱逐。** 已解析的 blob URL 一直活到 Session binding 释放为止，它们背后已解码的图面也就整个会话都留着。

Host 早就为模型请求派生并缓存了已存图片的小版本：`readImageRequest` 按像素与字节策略投影一个附件，用附件 id、该策略与编码参数的摘要为结果命名，并保存在附件根目录下。显示路径一处都没用上它。

## Decision

一张持久图片有两个可供读取方指定的版本，由 `ImageDisplayVariant` 命名：`original` 是已存的规范化字节，`display` 是浏览器放进图块的小派生版本。`session.attachment` 携带必填的 `variant`，并应答所返回字节自身的 media type——派生版本的 media type 与它的引用并不相同。

`display` 版本由既有的派生路径产出，而不是另建一条。`displayImagePolicy` 把一个附件的固有尺寸换算成指定其展示版本的 `ImageRequestPolicy`，`readImageRequest` 则完全按处理模型请求版本的方式派生、校验并缓存它——内容寻址、惰性、持久，因此一张图片的首次读取付出编码代价，老会话无需回填即可受益。

### 预算按短边设定

`displayImagePolicy` 把源图缩放到**较短**的那条边达到 `shortEdge`，绝不放大，再用 `maxPixels` 为结果封顶。按总像素设预算会更简单，模型请求路径用的也正是它，但那样会让图片越长越窄——而长图恰恰是这种做法出错的场合。当一张图片的高度达到宽度的 1.9 倍时，`ImageGallery` 会让图块滚动展示它的全长，因为那是详情长图，其全部意义就在于里面的文字。`maxPixels` 随后兜住短边兜不住的情况：短边本就低于目标值的全景图。

这三个数值都由部署通过 Session Controller 的 `displayImageShortEdge`、`displayImageMaxPixels` 和 `displayImageMaxBytes` 配置字段掌握；`DEFAULT_DISPLAY_IMAGE_POLICY` 是它们的默认值。

### 各调用方分别请求哪个版本

图块、缩略图、主体 chip 与队列预览请求 `display`。打开一张图片、下载一张图片、把一张图片重新作为生成参考图附上则请求 `original`——参考图要喂给新一次生成，把缩略图交给模型会是画质回退；而下载必须产出用户认为自己正在保存的那个文件。

这三处在 Client 里并不是彼此独立的代码路径，这也正是必须写明它的原因：画廊的下载按钮和它的灯箱都复用了图块自己已解析的 URL。现在两者都各自解析 `original`。灯箱以图块已持有的版本打开，并在已存图片读取到达时替换掉它，因此打开是即时的，而最终留在屏幕上的是图片本身而不是它的缩略图。

### 缓存现在负责什么

`HistoricalImageCache` 按会话、版本和附件三者为键。它同时最多运行 `maxConcurrentImageReads` 次持久读取，其余排队，并把腾出的名额直接交给下一个等待者。保留的 `original` 字节超过 `originalImageBudgetBytes` 后按最久未使用顺序释放，且绝不包括刚读到的那个版本；`display` 版本永不被驱逐，它们既小又正在屏幕上。两个预算都是 `ui-conversation` 的配置字段。

`useNearViewport`（`ui-primitives`）把图块的读取推迟到它进入视口一屏之内，且只会从否变为是，因此滚回去是即时的，也不会有任何闪烁。没有 `IntersectionObserver` 的运行时从首帧起就回答是，这样是退回到预先加载，而不是让图块空着。

`base64ToBytes`（`dsh-util-crypto`）在一个循环里解码进预分配的缓冲区，缓存再把该缓冲区直接交给 `Blob`，不再多拷贝一遍。

## Alternatives considered

- **用 HTTP 路由而不是 RPC 提供附件字节**，以获得原生懒加载、ETag 与流式解码。暂时否决：`dsh-host-webserver` 写明 Electron 走 `file://` 加 IPC 且从不挂载它，所以这是第二条投递路径和第二道信任边界要维护，而当一个图块只要几百 KB 之后，剩下的增量已经很小。
- **在图片提交时就派生展示版本。** 否决：`readImageRequest` 本身就是 read-through 缓存，因此惰性派生在第二次读取时不会多付代价，不给生成过程增加延迟，也不需要为已存图片做迁移。
- **给展示版本一份自己的总像素预算**，与模型请求路径保持一致。因上文的长图理由否决。
- **为缓存条目做引用计数**，让被驱逐的 `original` 不可能在仍被显示时被撤销。否决为收益配不上这套机械：灯箱只持有它正在显示的那一帧并在每次移动时重新解析，而驱逐也绝不会碰最近一次读到的版本。

## Consequences

对于一个满是图片的 transcript，上线传输量与浏览器解码量按图块计大约下降两个数量级，屏幕外的图块在被靠近之前完全不产生代价。

Host 每次展示读取的工作量没有变化。即便派生版本已在磁盘上，`readRequestImageFile` 仍会读取已存字节并对其探测，因为判断缓存文件是否仍然有效需要源图的 alpha 通道，而 `ImageAttachmentRef` 并不携带它。因此一次展示读取对浏览器和网络更便宜，对 Host 则不然；要让它在 Host 侧也更便宜，就得把派生版本自身的元数据记在它旁边，本次改动没有这么做。

在同一次灯箱浏览中翻过超过 `originalImageBudgetBytes` 的全分辨率图片的浏览者，可能让较早某一帧的 URL 指向已释放的 blob。它会在下一次移动时重新解析，因此代价是一帧显示失败，而不是卡在那里。

`session.attachment` 现在要求 `variant` 并多应答一个 `mediaType`；本仓库中的每个调用方都随之更新，不存在带默认值的写法。
