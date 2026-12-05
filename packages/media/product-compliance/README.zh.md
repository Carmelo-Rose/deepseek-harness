---
description: "按名创内容规范检查商品文案、图片和淘宝链接，保留证据并明确列出未检测内容。"
kind: "package-reference"
---

# @deepseek-ai/dsh-product-compliance

[English](README.md) | 中文

## 概述

批量检查商品素材或淘宝／天猫链接，保留报告及原始证据。MINISO 和名创优品是允许出现的自有品牌；商品自己的系列名、风格标题和面料英文不是他牌。人物照片右下角已经定位到一行文字时，按已有 AI 标注处理。其他内容规则仍适用。报告有具体证据的内容问题，仅对已明确的第三方对象保留授权核对待办。商品编码、成分、尺寸和运营上架状态对照商品表格。无依据的候选不索证、不要求人工确认。检测不会修改原素材或商品链接。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步阅读](#further-exploration)
- [Model Experience](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

网关模型策略可为新检测任务选择千问视觉模型；任务记录模型身份，续跑时要求当前选择一致。审计输入中的模型地址和关闭思考选项可重建千问请求的 `enable_thinking: false`；历史记录显式保存的 `thinking` 字段优先。

通过 [Web 覆盖层](../../../apps/cli/config/examples/product-compliance.cordis.yml) 挂载服务。[用户指南](../../../docs/user/guide/product-compliance.zh.md) 介绍从输入框直接提交和查看报告。需要已有 Agent、附件、后台任务及 storage-domain 服务；可选工具和界面包共用本服务。接收 Agent 需要一个 tool-jobs 控制器，内置 Web 预设已经提供；不要在 Host 重复挂载，否则会重复投递完成通知。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `roots` | `[]` | 稳定来源 id、标签和私有 Host 目录；共享盘不可用不影响插件启动。 |
| `logoReferences` | `[]` | 批准的 Logo 图片，每项填写唯一 `id` 和绝对 `path`；空列表不执行本地图案比对。 |
| `logoComparison` | Loader 默认值 | 区域定位、像素差异、局部差异窗口和对齐容差的限制。 |
| `logoSizeToleranceRatio` | `0.05` | 相对宽度或高度的差异在该比例内时，不认定大小不一致。 |
| `logoPlacements` | `[]` | 主图 Logo 的规定矩形，每项填写图片 `width`、`height` 和 `box`；宽高比相同的其他尺寸按比例缩放该矩形。空列表时 Logo 位置和大小由模型判断。 |
| `logoPlacementTolerancePixels` | `4` | 与规定矩形各边允许的偏差，以该规定尺寸的像素计，并随图片缩放。 |
| `logoClaimPaddingPixels` | `8` | 区分核验 Logo 与邻接文字时使用的原图像素边距；核验结果保留与原始观察的关联。 |
| `masterWorkbookPath` | 未设置 | 只读商品参考表的绝对路径。 |
| `masterSheetName` | `2026秋冬款` | 商品参考数据所在工作表。 |
| `masterSizeDefaultUnit` | `cm` | 参考表尺寸未标单位时使用的单位，可选 `mm`、`cm`、`m`。明确标注的单位优先；商品证据不继承此单位。 |
| `masterWorkbookLimits` | Loader 默认值 | ZIP 目录、所选 XML、行数、单元格文本和共享字符串的读取上限。 |
| `visionBaseUrl` | `https://api.deepseek.com` | OpenAI 兼容端点，调用时追加 `/chat/completions`。 |
| `visionModel` | `deepseek-flash` | 图片识别和结合商品上下文判断所用模型。 |
| `visionApiKeyEnv` | `DEEPSEEK_API_KEY` | 通过凭据服务解析的引用；未挂载凭据服务时读取环境变量。 |
| `visionDisableThinking` | `false` | 发送 `thinking:{type:'disabled'}`，避免推理模型把全部答复预算用于思考。 |
| `visionTemperature` | `0` | 每次识别、复核和判断请求使用的采样温度，范围 0–2；`0` 尽量减少同一素材重复检测之间的差异。 |
| `visionRetries` | `1` | 单次模型调用遇到超时、网络失败、429 或 5xx 后的额外尝试次数；整数范围 0–5。每次尝试都有完整的 `visionTimeoutMs`，并各自记录一条 `productCompliance/model-input`。 |
| `productConcurrency` | `2` | 同一报告内同时检测的商品数，整数范围 1–16。 |
| `imageConcurrency` | `4` | 同一报告共用的图片识别并发上限，整数范围 1–16。 |
| `browserCdpUrl` | 省略 | 各租户共用、已登录 Chrome 的 DevTools 地址；优先于私有配置目录。 |
| `browserTunnelUrl` | 省略 | 共享 Chrome 使用的 IPv4 回环 CONNECT 代理，例如 `http://127.0.0.1:9334`；配置 `browserCdpUrl` 时必填。 |
| `browserTunnelListenPort` | 省略 | 仅在一个常驻 Host 启动共享监听器；零表示分配端口并记录其 URL。其他租户 Host 只填写 `browserTunnelUrl`。 |
| `browserStartTask` | （空） | CDP 不可达时启动共享 Chrome 的 Windows 计划任务；仅在配置 `browserCdpUrl` 时使用。留空不自动启动。 |
| `browserStartTimeoutMs` | `30000` | 启动任务后等待共享 Chrome DevTools 端点的毫秒数。 |
| `browserProfileDir` | 省略 | 检测浏览器后备使用的租户私有绝对目录。 |
| `browserAllowFakeIp` | `false` | 接受 TUN 代理为共享隧道允许的域名返回的 fake-ip DNS 地址（`198.18.0.0/15`）。 |
| `browserDnsServers` | `[]` | 本 Host 所拥有的监听器或私有浏览器使用的 DNS 服务器 IP。配置后每个 CONNECT 连接仅解析 IPv4 A 记录；空列表使用系统 DNS。所有结果都必须符合公网地址策略，TCP 连接直接使用已检查的数字地址。引用共享隧道的租户使用该监听器的 DNS 策略。 |
| `limits` | Loader 默认值 | 文件数、商品数、字节、文本、像素及图片重叠分块限制。 |
| `wecomAgentId` | `1000009` | 企业微信自建应用的 AgentId。接收人在「Agent应用」会话中看到消息。 |
| `wecomCorpIdEnv` | `PRODUCT_COMPLIANCE_WECOM_CORP_ID` | 存放企业 ID 的环境变量名。发送时由服务机读取，不写入配置。 |
| `wecomSecretEnv` | `PRODUCT_COMPLIANCE_WECOM_SECRET` | 存放应用 Secret 的环境变量名。发送时由服务机读取，不写入配置。 |
| `wecomRecipients` | `[]` | 没有企业微信凭据时显示的成员。`label` 是显示名，`userId` 是通讯录 UserID，可以留空。空名单保持为空。 |
| `wecomDemo` | `false` | 测试模式开关。为 true 时，企业微信渠道只列出 `wecomDemoRecipients`，该渠道标明测试模式，该渠道的发送只模拟成功，不请求企业微信。工作台名单和发送仍走各自的路径。不使用正式企业微信名单，也不写入正式发送记录。 |
| `wecomDepartmentName` | `温州包罗` | 两项凭据都已设置且测试模式关闭时读取的部门名。只列出应用当前已经可见的部门。 |
| `wecomDemoRecipients` | `[]` | 仅在 `wecomDemo` 为 true 时使用的演示成员。标签和标识都不要使用正式通讯录用户。开关关闭时忽略。 |
| `shareRecipients` | `[]` | 登录后可以打开分享报告的 dsh 账号。`accountId` 是登录账号标识。设置了 `DSH_GATEWAY_USER` 时，工作台名单改读网关目录，不再使用这个字段。 |

转发已完成的报告时，企业微信自建应用会先发送概览图和简短计数，再发送 Excel 文件；也可以授权已配置的 dsh 账号登录后打开同一份概览，再查看证据。Excel 只作为下载。两项凭据都已设置且测试模式关闭时，弹层只列出 `wecomDepartmentName` 及其应用已经可见的子部门的名称和 UserID，发送也只接受这些成员。读取失败时显示一行说明并停用发送，不会自动勾选。成功名单缓存 10 分钟，失败结果缓存 60 秒。不在这份名单里的 UserID 会在请求企业微信发送之前被拒绝。名单内的成员若被企业微信拒绝，仍以 `invaliduser` 或错误码 81013 失败。同一份报告发给同一个 UserID 时，再次发送需要确认。企业 ID 和应用 Secret 只放在上面命名的服务机环境变量中。没有这些变量时，弹层保持原来的未开通说明，不会读取部门。网关以 `DSH_GATEWAY_USER` 拉起这个 Host 时，工作台名单是该目录去掉当前登录名后的结果。发送按协议 2 POST 到 `DSH_GATEWAY_INTERNAL_URL/__gw/internal/report-shares`，并在 `Authorization: Bearer` 中带上 `DSH_GATEWAY_SHARE_TOKEN`：先发送这份报告实际引用的本地文件分块，再发送报告和 manifest。不读取外部网址。令牌不返回给浏览器，也不写入日志。每条请求预留 512 字节，让网关把 `recipients` 换成 `from` 之后仍不超过 2 MiB。单个分块原文不超过 1 MiB。一份报告最多复制 20 个文件、共 20 MiB，暂存分块 10 分钟后失效。`POST /__share/internal/deliveries` 接受同一个 Bearer 令牌，核对每个文件的字节数和 sha256，把文件写入这个 home，改写报告里的文件引用，再把报告存给 `DSH_GATEWAY_USER`。正文超过 2 MiB 时回答 413，正文是 `payload too large`，并关闭连接。没有令牌时回答 404，令牌不符时回答 401。收到 SIGTERM、SIGINT，或进入 profile 关停时，这个 Host 在进程退出前进入 draining。draining 期间，这条路由在检查请求或写入分块、报告之前回答 503，正文是 `{error:"recipient_unavailable", reason:"recipient_unavailable"}`。当 `DSH_PARENT_IPC_SHUTDOWN` 为 `1` 且存在 `process.send` 时，进入这次 draining 会发送一次 `{type:"dsh-draining"}`；发送失败不改变关闭。已经开始的写入会写成完整文件，或者删掉临时文件。完全相同的再次提交是幂等的。本机已有同一报告标识且没有投递记录时回答 409，不覆盖。已识别的拒绝带协议 `reason`：`incomplete`、`too_large`、`internal` 或 `rejected`，不包含抛出的原文。正文校验通过之后、写入之前会检查取消；失败会回滚报告行和暂存分块。打开这份副本时核对网关登录名，不核对 DeepSeek 账号标识。逐人失败使用协议里的 reason，其他值都记为 `internal`。投递写入失败时回答 500，正文是 `{"error":"delivery failed","reason":"internal"}`，并记录步骤（`mkdir`、`open`、`write`、`fsync`、`rename`、`cleanup` 或其他）以及短的文件系统 `errno`、`code`、`syscall`。日志不包含路径、请求正文或令牌。

全部字段见生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-product-compliance)。链接使用 `links` 来源，上传文件和文案使用 `materials` 来源。`report` 来源接受本会话拥有的 `reportId`，保留素材路径、部位和商品分组，重新读取已保存的原始素材并创建独立检测；链接商品重新采集。原报告保持不变。正在检测或等待登录的报告需先完成或取消，再重新检测。没有明确分组时，`grouping: 'single'` 将全部素材保留为一个商品。可选 `groups` 在展开 ZIP 前将每个原始上传路径分配给一个命名商品；各组可有自己的文案，同名商品仍保持独立。明确分组要求 `grouping: 'single'`，且不传顶层 `name`、`text`。全部分组共用商品数、文件数、字节和文字上限。直接 UI 将附件旁的网址当作文案，共享盘来源仍供其他 Host 客户端及工具使用。

Logo 标准样本是发布目录之外的只读部署文件。使用紧贴裁切的透明 PNG，只有标志本身不透明：可以是一个连通的标志，例如带内部字样的购物袋，也可以是同一字母标中分开的字母，例如 `MINISO`。服务在激活时校验并保存标准样本的不可变副本；文件无法读取时激活失败。内置 Web 覆盖层可通过 `PRODUCT_COMPLIANCE_LOGO_REFERENCE` 指定样本。本地像素匹配比较标志形状，可直接接受匹配的 Logo，同时测量匹配 Logo 的主色；与标准色的距离超过 `logoComparison.maxForegroundColorDistance` 时报告 Logo 修改项。主图的尺寸或宽高比有 `logoPlacements` 配置时，左上方匹配 Logo 的位置和大小与该矩形比较。视觉检查只报告明确的错误版本、品牌字母改动或整体严重变形；正常字距、细微笔画、压缩和等比例缩放均接受。视觉判断不确定或像素区域无法定位时，不产生人工确认或补查项，也不将该 Logo 记为已核验。图片读取和模型调用失败仍保持未检测，并可补查。核验结果保留与原始观察的关联，并覆盖内部品牌观察，不受观察顺序影响。已核验的 Logo 即自有标志，其 OCR 读法不能证明他牌、第三方 IP、授权待办、错字或 Logo 缺陷。第三方 IP 品牌位置结果须指明自有标志及其 OCR 读法以外的具体 IP。附近文字和独立图案仍会检查；位置及大小检查保留原图测量值。视觉检查包含原图，避免将局部裁剪遗漏当成缺陷。

Chrome 自己发送 HTTPS 请求并处理 TLS 协商、Cookie 和重定向。回环 CONNECT 隧道限制目标域名、拒绝内网 DNS 结果，并直接连接已检查的地址，不解密 TLS。CDP 按已配置的单文件和总字节限制读取解压后的响应流；超限或中断的资源保持未检测。图片下载使用同一 Chrome 上下文。私有浏览器自动配置自己拥有的临时隧道。共享 Chrome 需要 `browserTunnelUrl`、匹配的 `--proxy-server` 启动参数，以及一个共享监听器。共享 Chrome 必须对所有协议使用同一个固定代理，不使用 PAC 规则、按协议直连或绕过例外。打开任何商品或登录网址前，每个自有页面都必须通过 Chrome 取得监听器身份，并完成本地 HTTPS CONNECT 探针；HTTP 或 HTTPS 代理缺失时拒绝继续。启动和环境设置见[共享浏览器迁移说明](../../../docs/upgrade-guide/v0.2.1-rc.2/native-taobao-browser/guide.zh.md)。租户使用 Chrome 期间，隧道 Host 必须持续运行；停止它之前先停止租户采集。无需安装证书，原生网络请求也不能保证淘宝不再要求账号验证。

Host 在创建报告或启动浏览器上下文前规范化每个 `links` 项。淘宝和天猫商品网址，以及已识别的 `m.tb.cn`、`e.tb.cn` 和 `s.click.taobao.com` 分享链接，仍使用原有规则。带 `goods_id` 或 `id` 的 `mms.pinduoduo.com` 网址会改写成 `https://mms.pinduoduo.com/goods/goods_detail?goods_id=…`，不会打开编辑商品路径。任意一个无效网址都会以 `product-compliance/invalid-link` 拒绝整个请求，不创建失败报告。

拼多多检测读取商品详情页的装修预览和商品 ID 一致的买家预览，采集商品标题、轮播主图、带规格名称的 SKU 图，以及包含产品参数在内的完整详情图片序列。详情序列无法与买家预览核对或图片无法读取时，覆盖保持不完整。纯品牌介绍详情图会跳过并在报告列出；混有商品内容或分类不确定的图片继续按商品内容检查，不生成分类人工项。`pddPreviewTimeoutMs` 设置预览采集截止时间，与每次视觉模型调用分开；浏览器初始化和清理可能稍后结束。被取消的初始化未结束期间，新报告和登录请求会收到 `browser-busy`；自有标签页无法关闭时需管理员检查。商家表单不是检测素材，这条路径不提交、不编辑、不发布商品。预览登录页可通过「预览」旁的「刷新」恢复；没有预览的商家登录页会使该商品失败。共享 CONNECT 隧道允许 `pinduoduo.com`、`yangkeduo.com` 和 `pddpic.com`；淘宝页面路由只允许淘宝和天猫目标。

所有 Remote 操作按 Agent 寻址。上传回执和会话附件只在接收 Agent 下解析；报告及证据读取需要匹配报告所属的原始会话，或已登录且已被授予该报告的 dsh 账号。其他会话得到与报告不存在相同的不可用结果。`sharedReport` 区分未登录和未授权。直接请求提供 `userText` 时，原始文字与已解析的附件会在任务接单后保存为用户消息，显示在可见报告卡片之前；省略时不额外创建用户消息。可选的 `folderOrigins` 独立于商品分组，记录原始文件夹名称和上传路径；每条路径必须在提交素材中存在且只归属一个文件夹。已接单消息在来源中保留各文件夹的原始字节总量，以及最终内容位置、附件标识和相对路径的对应关系；重复的相同图片仍是独立出现的素材。旧来源保留通常的附件展示。启用可选的会话标题服务时，尚未命名的会话在检测开始时使用 `检测 ·` 和首个确认商品的 `62` 开头八位货号作为标题，没有匹配货号时使用商品名称；多个商品会显示数量。链接检测暂时使用 `检测 · 商品`，获取首个商品名称后更新，登录或重试后获取名称也会更新。用户重命名过的会话和已有标题的会话保留原有标题。记录输入不会启动对话模型回合。没有文件名的会话图片会获得安全的显示名称，并保留附件标识。素材路径始终为相对路径；检测前会拒绝重复路径、不安全路径，以及超过已配置文件数、字节、商品数、文字和像素限制的请求。

上传文件和 ZIP 内名为 `Thumbs.db` 的文件会被忽略。文件夹、散文件、ZIP 内容和共享盘快照按实际提交的素材检测；未提交标题、主图、SKU 或详情不产生缺失提示。文件夹名和分组名仅用于显示，不作为标题证据。明确指定的部位优先于路径分类。SKU 目录及主图目录直属文件名中的 SKU 标记优先归为 SKU；`主图/750`、`主图/800` 仍归主图，`images` 归详情。链接仍要求完整采集四个部位。

已提交部位的读取失败、图片识别失败和没有可识别内容的图片仍列为未检测。未分类图片的内容可读取但归属未确认时列为需人工复核。无依据的授权、错字和广告候选不进入结果。日文结果仅使用独立正文观察，排除 Logo 图形及其区域内的 OCR 误读。图片识别出的假名须经原图及引用区域复核确认后才报问题，因为识别可能把 `图片由AI生成` 等中文转写成日文；复核否定或无法确认时不产生结果，复核失败则保持未检测并可补查。每条低俗宣传候选均结合完整来源及原图独立复核；只有具体证据明确支持性暗示、露骨色情或粗俗辱骂时才报问题。普通设计、穿搭文案及无法确认的复核不产生低俗或人工核对项。原图读取、模型调用和答复解析失败仍明确列出，并可补查；原始模型答复仍保存在审计记录中。图片识别 JSON 无法解析时，提示答复格式异常并建议重试，不推断图片质量差或模型配置错误。未完成的规则复核保留所属业务规则；未完成的 `source-coverage` 结果表示素材或整轮检测失败。只有唯一文件位置、完整引文和已记录区域共同确定来源时，才纠正错误的素材引用。街景复核明确没有他牌，包括只出现自有品牌时，不产生品牌人工核对项。商品与图片识别使用上述并发上限；淘宝采集及报告写入保持串行，暂停或取消会等待正在检测的工作结束；被取消的浏览器初始化会继续隔离处理直至结束。历史报告保留原有结果，重新提交后采用当前判断。

商品与表格编码匹配时忽略 `MINISO-` 前缀。编码未匹配时，材质、尺寸和运营上架状态保持未核对，需先选择表格商品，不据此判断参数有问题。表格对照也读取 `product/other` 观察中明确标注字段名的参数，独立解析，不借用旁边的值。同一材质配方连续的百分比行合并，并保留完整引文；不同部位和含义不明的值保持独立。同一纤维的不同标注名称按该纤维比较：`羊毛` 与 `绵羊毛`、`粘胶纤维` 与 `粘纤`、`莱赛尔` 与 `莱赛尔纤维`、`莫代尔` 与 `莫代尔纤维`。所有品类的尺寸均在单位换算后比较数值；字段名或值中的“含须”“不含须”标注不影响结果，证据保留原始值。`masterSizeDefaultUnit` 只用于参考表未标单位的尺寸，因此按 `cm` 解释的 `55-60` 与商品证据 `55cm-60cm` 一致。新参考记录在原始单元格值旁保留 `sizeDefaultUnit`；旧报告缺少该字段时仍表示未知。参考版本包含工作表、记录和默认单位，参考资料变化后需要重新检测。

<a id="understand-the-implementation"></a>
## 理解实现

报告分别说明需要修改、需要确认和暂时无法判断的内容，不把这些结果与检测是否结束混为一谈。Excel 保留来源证据和原有数据列；暂无法判定的数量只统计实际导出的记录，不把图片数与栏目数相加。没有可用商品表格时，这一数量按商品编码、运营上架确认、成分与尺寸这 3 个分组计，并只导出一行说明。已知旧文案在显示和导出时使用简短说明，不改变保存的报告。已停用的检查不再进入报告摘要、导出和追问答复。

<details>
<summary>实现细节 — 点击展开</summary>

上传、安全 ZIP 展开和共享盘只读快照共用素材解析器。原始文件与模型图片分块保存为不可变附件。链接校验在报告持久化和浏览器获取之前完成。报告与成功的图片识别结果保存在 `product_compliance` 存储域。实际模型输入先写入并刷新会话，再发送请求；原始答复单独保留，包括已配置的 thinking 选项。读取报告和历史时将中断状态同步至会话卡片，不调用模型。继续检测可指定一个符合条件的商品，复用成功的识别结果，并用当前商品的全部证据重新判断；补查失败保留原有问题。不支持的文件、缺失原图、不完整部位和归属不明区域需要补充素材或人工复核。启动准备过程中取消会阻止后台任务启动。

报告发布记录保留批次计数，以及各商品的名称、生命周期状态、要改数、需确认数、未检测数、补查资格和已有失败原因。空的内部资料占位不计入需确认数。旧发布记录可能缺少逐商品摘要或未检测数，字段缺失不能证明检测完整。检测任务保留归属、进度和取消能力，但关闭模型完成通知，继续执行后也一样。完成时更新报告及卡片，不注入消息，也不唤醒对话模型；用户主动追问时读取已保存报告。

浏览器可用的 `./overview` 入口计算与企业微信图片相同的 KPI、条形和优先处理计数。浏览器可用的 `./presentation` 入口整理已知问题模板，并让各输出端共用报告版本、检测范围和检查清单结果。采集范围不完整时不能给出无问题结论；只有无法检查的素材恰好是未读取图片时，才保留其他图片的部分检查结果。`./presentation-zh` 为 Host 消费方生成中文报告文字。两者都不改变输入的判断和证据；不认识的历史文案保留原文。

各租户共用 Chrome 保存登录状态；未配置 `browserCdpUrl` 时改用租户私有的持久化配置目录。配置 `browserStartTask` 后，DevTools 端点不可达时会执行该交互式任务的 `schtasks /Run`，并最多等待 `browserStartTimeoutMs`；原有登录配置目录保持不变。采集排除账号、联系方式和店铺促销字段。同一时间只允许一个报告或登录窗口导航并接收输入。因淘宝验证暂停的批次会释放浏览器：`productCompliance/account` 返回共用账号是否已登录，报告之外打开的登录窗口供操作员扫码，登录后批次继续。人工登录采用临时二进制画面与枚举输入操作；密码、验证码、Cookie 和登录截图不进入检测事件、附件和报告。来源导航与浏览器下载拒绝访问私有网络地址。

</details>

<a id="further-exploration"></a>
## 进一步阅读

- [媒体子系统](../../../docs/subsystems/media.zh.md) — 所属包族。
- [检测工具](../tool-product-compliance/README.zh.md) — 提交和追问查询。
- [检测界面](../ui-product-compliance/README.zh.md) — 导入、证据和登录操作。
- [后台任务](../../jobs/jobs/README.zh.md) — 进度、取消和归属。
- [共用淘宝浏览器](../../../.agents/notes/implemented/architecture/2026-10-23-product-compliance-shared-taobao-browser.zh.md) — 为什么所有租户共用一个已登录的 Chrome。
- [拼多多预览](../../../.agents/notes/implemented/feature/2026-10-27-pinduoduo-preview-compliance.zh.md) — 从商家商品详情链接采集买家可见素材。
- [人物照片水印](../../../.agents/notes/implemented/feature/2026-10-29-product-compliance-person-photos.zh.md) — 为什么逐张照片检查替代模特证明检查。

<a id="model-experience"></a>
## Model Experience

### 外部检测请求

#### What the model sees

识别模型收到所选图片分块。已归类的主图、SKU 和详情图全图按商品内容检查；只有未分类图片逐区区分商品、店铺、平台或归属不明。判断阶段接收商品观察和选定商品文字。只有归属不明区域包含可读取内容时，这些观察也进入判断，图片同时列为需人工复核；商品内容旁的归属不明片段仍被排除。无依据的候选不产生人工项；实际读取或模型故障和没有可识别内容的图片仍明确列出，并可补查。标准样本及实际匹配区域进入判断请求，原始识图观察仍保留。Logo 标准复核还接收原图，以区分可见差异与裁剪遗漏。范围包括已提交的标题、主图、SKU、详情和商品自身促销文案。表格对照使用明确标注的商品证据，并保留参考行及原始值。位置对齐且无歧义的图片观察会关联字段、值和配方续行；标签同一行的值优先于只在标签下方开始的文字，例如随后的备注；多个部位的材质成分不一致时需要人工确认。购物袋 Logo 内的笑脸属于标志本身，另加的独立笑脸仍需核验。每张独立人物照片检查其自身右下角，拼接图中的照片分别检查；照片边界不清时结合原图复核右下角，识别仍无法判定则列出技术原因和重试操作。右下角复核同时接收放大区域的局部对比度灰度图，颜色浅、半透明或接近背景色的标注只要在任一张中可辨认即算已标注，其余部分融入背景时，能辨认 `图片由AI生成` 中连续两个及以上的字（`AI` 算一个）也算；背景亮到完全盖住标注时没有可读内容。完整原图中的照片初估框越界时，裁剪后的区域仍结合原图复核，只有复核明确确认照片及右下角完整可见时才采用确定结论；内部图片分块截断的照片仍保持无法判定。内容判断遵循用户指南的[检测规则](../../../docs/user/guide/product-compliance.zh.md#inspection-rules)。文字引用保留原始换行，参数比较保留两处来源。端点必须支持 JSON 对象响应模式。`productCompliance/model-input` 和 `productCompliance/model-output` 保留请求、答复及可选 thinking 设置，不成为普通会话消息。登录输入不进入模型请求。直接提交不调用对话模型；用户主动追问时使用[检测工具](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-product-compliance)。需人工处理的结论以报告中的待确认项为准。

#### Token effect

标准图案匹配在本地执行。低俗宣传候选另增加上下文复核，图片证据会携带原图。每次人物照片右下角复核发送原图、放大区域及其局部对比度图。图片中每个不同的假名读法增加一次携带原图的复核调用；同一文件同一区域的重复读法复用该复核。未匹配的 Logo 图案和两处来源差异可能增加图片复核调用；同一商品内相同来源区域复用已有复核。图片识别与逐商品判断分别产生模型调用。同批重复图片复用识别结果，商品判断仍各自执行。

#### KV Cache effect

同一规则版本的指令保持稳定。商品文字、识别结果及图片分块随请求变化。

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- 检测图片、TXT、Markdown、CSV、TSV、XLSX 和 ZIP。Word、PDF、旧版 XLS 及不支持的表格内容不检测，缺失项会明确列出。
- 真实淘宝登录、公司网络、共享盘权限和大文件夹导入需在目标服务机验收；来源受限或不完整时不会标成覆盖完整。
- 真实的拼多多商家登录、装修预览，以及 `pinduoduo.com`、`yangkeduo.com`、`pddpic.com` 以外的图片地址，需要在目标服务机验收。单元测试使用假预览，不会打开拼多多。
- 日文自动检查以可见平假名、片假名及半角片假名为依据；`日本製` 等纯汉字日文需要人工检查。
- 首版直接使用视觉模型，不依赖服务机 OCR。图片疑似错别字会对原图局部重新识别；识别不清或结果不一致时需人工核对。Logo 标准和授权记录需要另行提供，才能作确定核验。
- 浏览器资料属于租户私有部署数据；不能让多个租户 Host 共用，也不能放进发布目录。
- 企业微信转发需要服务机设置 `wecomCorpIdEnv` 和 `wecomSecretEnv` 所命名的环境变量。两项都设置后，弹层读取可见部门，不再使用 `wecomRecipients`。修改任一变量后需要重启 Host。单元测试模拟部门读取和 `message/send`，不会联系企业微信。dsh 分享只匹配这台 Host 上已登录的账号，不是公开链接。没有 `DSH_GATEWAY_USER` 时，`shareRecipients` 仍是工作台名单。有该登录名时，弹层读取网关目录，发送只复制这份报告引用的文件，并遵守协议 2 的限额（正文 2 MiB、分块 1 MiB、20 个文件、共 20 MiB）。失败使用本地化 reason，不显示网关返回的错误原文。
- 企业微信测试模式默认关闭。运维把 `PRODUCT_COMPLIANCE_WECOM_DEMO` 设为 `1`，并把 `PRODUCT_COMPLIANCE_WECOM_DEMO_RECIPIENTS` 设为演示用的 `{label,userId}` JSON 数组，然后重启 Host。随附覆盖层把这两个变量读入 `wecomDemo` 和 `wecomDemoRecipients`。示例数组见 [wecom-demo-recipients.example.json](tests/fixtures/wecom-demo-recipients.example.json)。去掉该变量，或把它改成不是 `1` 的值，再重启，即恢复正式企业微信转发。已经在运行的 Host 不会看到事后修改的环境变量。
- 将 `PRODUCT_COMPLIANCE_EGRESS_PROBE` 设为 `1` 并重启 Host 后，会向 `https://api4.ipify.org/` 记录一次公网 IPv4。只有企业微信使用的 `fetch` 仍是启动时记录的 `fetch`，且已安装的代理策略让 `qyapi.weixin.qq.com` 与 `api4.ipify.org` 走同一条路由时才会发出。已安装的直连记为 `route=direct`，不要求存在代理 dispatcher。代理路由还要求该 dispatcher 仍是全局 dispatcher。`fetch` 被替换记 `reason=fetch-replaced`，两条路由不同记 `reason=route-differs`，没有已安装策略或代理 dispatcher 已不再是全局 dispatcher 记 `reason=unconfirmed`，检查抛错记 `reason=exception`。这些情况都不发请求。没有已安装策略不算直连。该开关默认关闭，不接受目标地址，也不开放 HTTP 接口。它不请求企业微信。开关只从 Host 进程自己的环境读取：只写在某个 shell 会话或 `.env` 文件里不算。Windows 计划任务要把 `set PRODUCT_COMPLIANCE_EGRESS_PROBE=1` 写进任务执行的启动 cmd；删掉这一行再重启即关闭。每一行诊断都写到 stderr，以 `出口诊断` 开头，并带 ISO 时间和 pid。stderr 保留检查行、唯一一次请求前的行和结果行。结果行同时交给 `productCompliance` logger 的 info。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护上下文 — 点击展开</summary>

本地测试使用真实 Loader 组合和 Chromium，并提供合成的平台响应；这些测试不能证明真实淘宝可用。拼多多测试使用假的手机预览，不会打开商家站点。

</details>
