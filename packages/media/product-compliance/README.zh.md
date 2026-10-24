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

通过 [Web 覆盖层](../../../apps/cli/config/examples/product-compliance.cordis.yml) 挂载服务。[用户指南](../../../docs/user/guide/product-compliance.zh.md) 介绍从输入框直接提交和查看报告。需要已有 Agent、附件、后台任务及 storage-domain 服务；可选工具和界面包共用本服务。接收 Agent 需要一个 tool-jobs 控制器，内置 Web 预设已经提供；不要在 Host 重复挂载，否则会重复投递完成通知。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `roots` | `[]` | 稳定来源 id、标签和私有 Host 目录；共享盘不可用不影响插件启动。 |
| `visionBaseUrl` | `https://api.deepseek.com` | OpenAI 兼容端点，调用时追加 `/chat/completions`。 |
| `visionModel` | `deepseek-flash` | 图片识别和结合商品上下文判断所用模型。 |
| `visionApiKeyEnv` | `DEEPSEEK_API_KEY` | 通过凭据服务解析的引用；未挂载凭据服务时读取环境变量。 |
| `visionDisableThinking` | `false` | 发送 `thinking:{type:'disabled'}`，避免推理模型把全部答复预算用于思考。 |
| `browserCdpUrl` | 省略 | 各租户共用、已登录 Chrome 的 DevTools 地址；优先于私有配置目录。 |
| `browserProfileDir` | 省略 | 检测浏览器后备使用的租户私有绝对目录。 |
| `browserAllowFakeIp` | `false` | 接受 TUN 代理为白名单淘宝域名返回的 fake-ip DNS 地址（`198.18.0.0/15`）。 |
| `browserDnsServers` | `[]` | 淘宝请求可选的 DNS 服务器 IP。配置后每个请求仅解析 IPv4 A 记录；空列表使用操作系统解析器。仍会检查公网地址并将请求固定到已验证地址。此设置不会更改系统 DNS 或代理配置。 |
| `limits` | Loader 默认值 | 文件数、商品数、字节、文本、像素及图片重叠分块限制。 |

全部字段见生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-product-compliance)。链接批次使用 `links` 来源，文案和上传文件使用 `materials` 来源。`materials` 请求使用 `grouping: 'single'` 时，所有文件、展开的 ZIP 内容和文案始终是一个商品。直接输入 UI 固定使用该分组，将附件旁的网址当作文案，且不显示已配置的 `roots`；其他 Host 客户端和工具仍可调用共享盘请求。

Host 在创建报告或启动浏览器上下文前，使用已有淘宝和天猫规则规范化每个 `links` 项。支持商品直链以及已识别的 `m.tb.cn`、`e.tb.cn` 和 `s.click.taobao.com` 分享链接。任意一个无效或非淘宝网址都会以 `product-compliance/invalid-link` 拒绝整个请求，不创建失败报告。

所有 Remote 操作按 Agent 寻址。上传回执和会话附件只在接收 Agent 下解析；报告及证据读取还需匹配报告所属的原始会话。直接请求提供 `userText` 时，原始文字与已解析的附件会在任务接单后保存为用户消息，显示在可见报告卡片之前；省略时不额外创建用户消息。记录输入不会启动对话模型回合。没有文件名的会话图片会获得安全的显示名称，并保留附件标识。素材路径始终为相对路径；检测前会拒绝重复路径、不安全路径，以及超过已配置文件数、字节、商品数、文字和像素限制的请求。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

上传、安全 ZIP 展开和共享盘只读快照共用素材解析器。原始文件与模型图片分块保存为不可变附件。链接准入和采集使用同一规范化器，因此校验在报告持久化和浏览器获取之前完成。同批图片识别可以复用，每个商品仍结合自己的上下文单独判断。报告保存在 `product_compliance` 存储域。实际模型输入先写入并刷新会话，再发送请求；原始答复单独保留。启用 `visionDisableThinking` 时，记录的输入会包含与实际请求相同的 thinking 选项。没有活动执行或启动操作的报告显示为中断，存储恢复后也可继续；继续只检查未完成商品，并保留已提交结果。启动准备过程中取消会阻止后台任务启动。

报告发布记录保留批次计数，以及各商品的名称、生命周期状态、要改数、需确认数和已有失败原因。空的内部资料占位不计入需确认数。旧发布记录可能不含逐商品摘要；读取方保留批次摘要，不据此推断检测无问题。检测任务保留归属、进度和取消能力，但关闭模型完成通知，继续执行后也一样。完成时更新已保存的报告及卡片，不注入消息，也不唤醒对话模型；用户主动追问时读取已保存报告。

各租户共用 Chrome 保存登录状态；未配置 `browserCdpUrl` 时改用租户私有的持久化配置目录。采集排除账号、联系方式和店铺促销字段。同一时间只允许一个报告或登录窗口导航并接收输入。因淘宝验证暂停的批次会释放浏览器：`productCompliance/account` 返回共用账号是否已登录，报告之外打开的登录窗口供操作员扫码，登录后批次继续。人工登录采用临时二进制画面与枚举输入操作；密码、验证码、Cookie 和登录截图不进入检测事件、附件和报告。来源导航与浏览器下载拒绝访问私有网络地址。

</details>

<a id="further-exploration"></a>
## 进一步阅读

- [媒体子系统](../../../docs/subsystems/media.zh.md) — 所属包族。
- [检测工具](../tool-product-compliance/README.zh.md) — 提交和追问查询。
- [检测界面](../ui-product-compliance/README.zh.md) — 导入、证据和登录操作。
- [后台任务](../../jobs/jobs/README.zh.md) — 进度、取消和归属。
- [共用淘宝浏览器](../../../.agents/notes/implemented/architecture/2026-10-23-product-compliance-shared-taobao-browser.zh.md) — 为什么所有租户共用一个已登录的 Chrome。

<a id="model-experience"></a>
## Model Experience

### 外部检测请求

#### What the model sees

配置的检测模型收到版本化内容规则，以及所选商品文字或图片分块。其 OpenAI 兼容端点必须支持 JSON 对象响应模式，该模式会保存在输入审计中。启用 `visionDisableThinking` 时，请求会附带禁用推理的选项，且审计记录会保留该选项。识别结果可保留带原图坐标的文字观察；文字引文会按原文行核对，跨相邻 TXT/MD 行时保留换行符，缺失业务记录时不引用素材。无效答复和无法定位的证据仍标为未检测。`productCompliance/model-input` 和 `productCompliance/model-output` 记录这些外部调用，不作为普通会话消息。登录交互不进入模型请求。直接 UI 提交不调用主会话模型；对话调用方仍可通过[检测工具](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-product-compliance)启动检测并读取已保存结果。

#### Token effect

图片识别与逐商品判断分别产生模型调用。同批重复图片复用识别结果，商品判断仍各自执行。

#### KV Cache effect

同一规则版本的指令保持稳定。商品文字、识别结果及图片分块随请求变化。

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- 检测图片、TXT、Markdown、CSV、TSV、XLSX 和 ZIP。Word、PDF、旧版 XLS 及不支持的表格内容不检测，缺失项会明确列出。
- 真实淘宝登录、公司网络、共享盘权限和大文件夹导入需在目标服务机验收；来源受限或不完整时不会标成覆盖完整。
- 首版直接使用视觉模型，不依赖服务机 OCR。Logo 标准及内部审批、授权记录需要另行提供，才能作确定核验。
- 浏览器资料属于租户私有部署数据；不能让多个租户 Host 共用，也不能放进发布目录。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护上下文 — 点击展开</summary>

本地测试使用真实 Loader 组合和 Chromium，并提供合成的平台响应；这些测试不能证明真实淘宝可用。

</details>
