---
description: "按名创内容规范检查商品文案、图片和淘宝链接，保留证据并明确列出未检测内容。"
kind: "package-reference"
---

# @deepseek-ai/dsh-product-compliance

[English](README.md) | 中文

## 概述

批量检查商品素材或淘宝／天猫链接，保留报告及原始证据。MINISO 和名创优品是允许出现的自有品牌，其他内容规则仍适用。有明确证据的低俗宣传可标为发现问题；代言缺少授权材料时保持待核验。缺少价格、审批、参数或授权依据的项目保持待核验。检测不会修改原素材或商品链接。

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
| `visionBaseUrl` | `https://api.deepseek.com` | OpenAI 兼容端点，调用时追加 `/chat/completions`。 |
| `visionModel` | `deepseek-flash` | 图片识别和结合商品上下文判断所用模型。 |
| `visionApiKeyEnv` | `DEEPSEEK_API_KEY` | 通过凭据服务解析的引用；未挂载凭据服务时读取环境变量。 |
| `visionDisableThinking` | `false` | 发送 `thinking:{type:'disabled'}`，避免推理模型把全部答复预算用于思考。 |
| `productConcurrency` | `2` | 同一报告内同时检测的商品数，整数范围 1–16。 |
| `imageConcurrency` | `4` | 同一报告共用的图片识别并发上限，整数范围 1–16。 |
| `browserCdpUrl` | 省略 | 各租户共用、已登录 Chrome 的 DevTools 地址；优先于私有配置目录。 |
| `browserTunnelUrl` | 省略 | 共享 Chrome 使用的 IPv4 回环 CONNECT 代理，例如 `http://127.0.0.1:9334`；配置 `browserCdpUrl` 时必填。 |
| `browserTunnelListenPort` | 省略 | 仅在一个常驻 Host 启动共享监听器；零表示分配端口并记录其 URL。其他租户 Host 只填写 `browserTunnelUrl`。 |
| `browserProfileDir` | 省略 | 检测浏览器后备使用的租户私有绝对目录。 |
| `browserAllowFakeIp` | `false` | 接受 TUN 代理为共享隧道允许的域名返回的 fake-ip DNS 地址（`198.18.0.0/15`）。 |
| `browserDnsServers` | `[]` | 本 Host 所拥有的监听器或私有浏览器使用的 DNS 服务器 IP。配置后每个 CONNECT 连接仅解析 IPv4 A 记录；空列表使用系统 DNS。所有结果都必须符合公网地址策略，TCP 连接直接使用已检查的数字地址。引用共享隧道的租户使用该监听器的 DNS 策略。 |
| `limits` | Loader 默认值 | 文件数、商品数、字节、文本、像素及图片重叠分块限制。 |

全部字段见生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-product-compliance)。链接使用 `links` 来源，上传文件和文案使用 `materials` 来源。没有明确分组时，`grouping: 'single'` 将全部素材保留为一个商品。可选 `groups` 在展开 ZIP 前将每个原始上传路径分配给一个命名商品；各组可有自己的文案，同名商品仍保持独立。明确分组要求 `grouping: 'single'`，且不传顶层 `name`、`text`。全部分组共用商品数、文件数、字节和文字上限。直接 UI 将附件旁的网址当作文案，共享盘来源仍供其他 Host 客户端及工具使用。

Chrome 自己发送 HTTPS 请求并处理 TLS 协商、Cookie 和重定向。回环 CONNECT 隧道限制目标域名、拒绝内网 DNS 结果，并直接连接已检查的地址，不解密 TLS。CDP 按已配置的单文件和总字节限制读取解压后的响应流；超限或中断的资源保持未检测。图片下载使用同一 Chrome 上下文。私有浏览器自动配置自己拥有的临时隧道。共享 Chrome 需要 `browserTunnelUrl`、匹配的 `--proxy-server` 启动参数，以及一个共享监听器。共享 Chrome 必须对所有协议使用同一个固定代理，不使用 PAC 规则、按协议直连或绕过例外。打开任何商品或登录网址前，每个自有页面都必须通过 Chrome 取得监听器身份，并完成本地 HTTPS CONNECT 探针；HTTP 或 HTTPS 代理缺失时拒绝继续。启动和环境设置见[共享浏览器迁移说明](../../../docs/upgrade-guide/v0.2.1-rc.2/native-taobao-browser/guide.zh.md)。租户使用 Chrome 期间，隧道 Host 必须持续运行；停止它之前先停止租户采集。无需安装证书，原生网络请求也不能保证淘宝不再要求账号验证。

Host 在创建报告或启动浏览器上下文前规范化每个 `links` 项。淘宝和天猫商品网址，以及已识别的 `m.tb.cn`、`e.tb.cn` 和 `s.click.taobao.com` 分享链接，仍使用原有规则。带 `goods_id` 或 `id` 的 `mms.pinduoduo.com` 网址会改写成 `https://mms.pinduoduo.com/goods/goods_detail?goods_id=…`，不会打开编辑商品路径。任意一个无效网址都会以 `product-compliance/invalid-link` 拒绝整个请求，不创建失败报告。

拼多多检测只读取商品详情页右侧的手机预览 iframe（`decoration_preview` 或 `yangkeduo`）。它缓慢向下滚动，看到「产品参数」标题就停止。该标题以上的图片交给现有视觉模型。参数卡片、标题以下的内容，以及左侧商家表单，都不是检测输入。这条路径不提交、不编辑、不发布商品。预览 iframe 显示登录页时，点击「预览」旁边的「刷新」恢复。没有预览的商家登录页会使该商品失败，并且不会打开淘宝登录窗口。共享 CONNECT 隧道同时允许 `pinduoduo.com`、`yangkeduo.com` 和 `pddpic.com`。淘宝页面路由仍然只允许淘宝和天猫目标。

所有 Remote 操作按 Agent 寻址。上传回执和会话附件只在接收 Agent 下解析；报告及证据读取还需匹配报告所属的原始会话。直接请求提供 `userText` 时，原始文字与已解析的附件会在任务接单后保存为用户消息，显示在可见报告卡片之前；省略时不额外创建用户消息。记录输入不会启动对话模型回合。没有文件名的会话图片会获得安全的显示名称，并保留附件标识。素材路径始终为相对路径；检测前会拒绝重复路径、不安全路径，以及超过已配置文件数、字节、商品数、文字和像素限制的请求。

未分类上传图按实际提交素材检测，不会仅因未指定标题、主图、SKU 或详情就报告这些部位缺失；已分类部位的读取失败、图片识别失败和证据无法定位仍列为未检测。商品与图片识别使用上述并发上限；淘宝采集及报告写入保持串行，暂停或取消会等待已启动的工作结束。历史报告保留原有结果，重新提交后采用当前判断。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

上传、安全 ZIP 展开和共享盘只读快照共用素材解析器。原始文件与模型图片分块保存为不可变附件。链接校验在报告持久化和浏览器获取之前完成。报告与成功的图片识别结果保存在 `product_compliance` 存储域。实际模型输入先写入并刷新会话，再发送请求；原始答复单独保留，包括已配置的 thinking 选项。读取报告和历史时将中断状态同步至会话卡片，不调用模型。继续检测可指定一个符合条件的商品，复用成功的识别结果，并用当前商品的全部证据重新判断；补查失败保留原有问题。不支持的文件、缺失原图、不完整部位和归属不明区域需要补充素材或人工复核。启动准备过程中取消会阻止后台任务启动。

报告发布记录保留批次计数，以及各商品的名称、生命周期状态、要改数、需确认数、未检测数、补查资格和已有失败原因。空的内部资料占位不计入需确认数。旧发布记录可能缺少逐商品摘要或未检测数，字段缺失不能证明检测完整。检测任务保留归属、进度和取消能力，但关闭模型完成通知，继续执行后也一样。完成时更新报告及卡片，不注入消息，也不唤醒对话模型；用户主动追问时读取已保存报告。

各租户共用 Chrome 保存登录状态；未配置 `browserCdpUrl` 时改用租户私有的持久化配置目录。采集排除账号、联系方式和店铺促销字段。同一时间只允许一个报告或登录窗口导航并接收输入。因淘宝验证暂停的批次会释放浏览器：`productCompliance/account` 返回共用账号是否已登录，报告之外打开的登录窗口供操作员扫码，登录后批次继续。人工登录采用临时二进制画面与枚举输入操作；密码、验证码、Cookie 和登录截图不进入检测事件、附件和报告。来源导航与浏览器下载拒绝访问私有网络地址。

</details>

<a id="further-exploration"></a>
## 进一步阅读

- [媒体子系统](../../../docs/subsystems/media.zh.md) — 所属包族。
- [检测工具](../tool-product-compliance/README.zh.md) — 提交和追问查询。
- [检测界面](../ui-product-compliance/README.zh.md) — 导入、证据和登录操作。
- [后台任务](../../jobs/jobs/README.zh.md) — 进度、取消和归属。
- [共用淘宝浏览器](../../../.agents/notes/implemented/architecture/2026-10-23-product-compliance-shared-taobao-browser.zh.md) — 为什么所有租户共用一个已登录的 Chrome。
- [拼多多预览](../../../.agents/notes/implemented/feature/2026-10-27-pinduoduo-preview-compliance.zh.md) — 为什么商家后台商品链接只读手机预览，并在「产品参数」处停止。

<a id="model-experience"></a>
## Model Experience

### 外部检测请求

#### What the model sees

识别模型收到所选图片分块，并将逐条观察归为商品、店铺、平台或归属不明。判断阶段只接收商品观察和选定商品文字；归属不明的内容保留为未检测。范围包括标题、主图、SKU、详情和商品自身促销文案。参数冲突要求同一规格、同一参数的两处可定位陈述；销量与库存是不同指标。缺少授权或业务资料时保持待核验。文字引用保留原始换行，参数比较保留两处来源。端点必须支持 JSON 对象响应模式。`productCompliance/model-input` 和 `productCompliance/model-output` 保留请求、答复及可选 thinking 设置，不成为普通会话消息。登录输入不进入模型请求。直接提交不调用对话模型；用户主动追问时使用[检测工具](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-product-compliance)。模型分类和推断仍需人工复核。

#### Token effect

图片识别与逐商品判断分别产生模型调用。同批重复图片复用识别结果，商品判断仍各自执行。

#### KV Cache effect

同一规则版本的指令保持稳定。商品文字、识别结果及图片分块随请求变化。

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- 检测图片、TXT、Markdown、CSV、TSV、XLSX 和 ZIP。Word、PDF、旧版 XLS 及不支持的表格内容不检测，缺失项会明确列出。
- 真实淘宝登录、公司网络、共享盘权限和大文件夹导入需在目标服务机验收；来源受限或不完整时不会标成覆盖完整。
- 真实的拼多多商家登录、预览滚动，以及 `pinduoduo.com`、`yangkeduo.com`、`pddpic.com` 以外的图片地址，需要在目标服务机验收。单元测试使用假预览，不会打开拼多多。
- 首版直接使用视觉模型，不依赖服务机 OCR。Logo 标准及内部审批、授权记录需要另行提供，才能作确定核验。
- 浏览器资料属于租户私有部署数据；不能让多个租户 Host 共用，也不能放进发布目录。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护上下文 — 点击展开</summary>

本地测试使用真实 Loader 组合和 Chromium，并提供合成的平台响应；这些测试不能证明真实淘宝可用。拼多多测试使用假的手机预览，不会打开商家站点。

</details>
