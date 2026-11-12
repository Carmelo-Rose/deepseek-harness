# Agent Note: Grsai 维护公告决定生成准入结果

Status: implemented

[English](2026-10-04-grsai-maintenance-admission.md) | 中文

## 问题

Grsai 在自己的模型页面把图片模型标为关闭。generate 接口在请求真正失败之前仍然接受该线路，所以运行 Grsai 的租户在 Image2 里仍能看到被关闭的线路可选，并可能为此花掉一次付费尝试；面向模型的 `generate_image` 工具同样会花掉一次。官网目录是匿名的、不需要账号密钥，但它不是有文档的状态接口，产品里也没有任何地方读取它。

维护是供应商状态，不是租户策略。使用其他供应商的部署保持全部线路可用；未挂载任何东西的部署行为与此前完全一致。这条公告也不能进入模型上下文：一个只有图片生成用得上的事实会跟随此后每一轮的请求前缀。

## 决策

`packages/media/grsai-model-status` 是可选的 Host 包。它在启动时和配置的当地时间读取供应商目录，在内存中持有一份 Host 级观察，并拒绝匹配的新生成。它不注册提示词、不注册工具 schema、不注册 Session 事件。

### 拒绝在哪里执行

`image-generation` 拥有决策点。`ImageGenerationService.generate()` 在供应商配置解析完成之后、加载参考图和提交供应商之前，用解析出的模型与基础 URL 运行 `image-generation/admit` waterfall。监听器拒绝时，运行结果的 Promise 变为拒绝，且没有任何 generate 请求离开进程。`resume()` 收集已有的供应商任务，不经过准入，因为那部分工作已经计费。

监控只是其中一个监听器。到达内核的消费方——`tool-generate-image`、`image2-mode`、`product-pipeline`——被同一个检查拒绝，且无需知道监控的存在，因此换一个入口无法绕过拒绝。

### 哪些线路，有效多久

`generationBaseUrl` 必填，指明此监控可以阻止的确切 image-generation 端点。URL 比较会去掉末尾斜杠，并拒绝内嵌凭据或非 HTTP 协议，所以配置写错也不会把阻止扩大到别的供应商。公告按 `resolveImage2Model(selection).model` 解析出的供应商线路匹配，因此覆盖选择器某个模型选择对应的不同清晰度变体。

尚未有检查成功、检查失败、成功结果已超过 `staleAfterMs`、或时钟早于记录的检查时间，都读作未知。未知允许生成：无法读取的供应商面板不能使产品无法生成，且没有任何公告越过自身有效期继续被执行。`available` 表示供应商未把该线路标为关闭，不声称探测成功。解码失败的目录响应——图片名重复、状态字段缺失、图片集合为空——会使整份观察失效，而不是把缺失的行读成可用。

### 观察如何到达 Host 与浏览器

`snapshot()` 读取当前观察，不访问供应商。`image2-mode` 通过 `modelStatus` Remote 发布它，未挂载监控时返回 `null`，读取方式是 `ctx.get('grsaiModelStatus')`。`api-remotes` 转发 `grsai-model-status/changed`；composer 插件在每个浏览器标签持有一份观察，第一个挂载的 chip seat 通过它的 hook seat 读取，收到该通知时重新发布。选择器在已公告的线路名旁标注状态、禁用该条，并收起它的清晰度子菜单；未知显示次要状态文字且仍可选择。两段文字都来自本包的 locale 词典。

### 调度

检查永不重叠。单个 `unref` 定时器瞄准 `timeZone` 中 `dailyTimes` 里最早严格晚于当前的当地时间，用 Temporal 计算，因此进程时区和浏览器时区都不决定计划。迟到唤醒只检查一次并把目标改到下一个未来时间，而不是补跑每个错过的时刻；重复时间在配置解析阶段合并。卸载时中止进行中的请求并等它结算完毕，fiber 才结束，因此已卸载的监控不会发出通知。

## 考虑过的替代方案

**从生成失败推断维护。** 内核已经上报供应商错误，不需要新表面。落选原因是这样发现维护要为每条线路花掉一次付费尝试，而且拒绝发生在用户点击之后而非之前。已交付的监控不运行付费探测，也不查看账户余额。

**在请求到达时读取目录。** 时效精确。落选原因是每条付费路径都要多一次供应商往返并新增一种失败方式，而公告的变化节奏是按天，不是按请求。

**在 `image2-mode` 或 `generate_image` 里执行拒绝。** 每个消费方了解自己的用户动作。落选原因是三个消费方共用一个供应商接口：写在其中一个里的检查，用户下一次走另一条路就绕过了，而决定必须在真正做出该决定的操作里执行。

**把维护走租户 entitlement 通道。** [`entitlement-policy`](../../../../docs/subsystems/entitlement-policy.zh.md) 已经在收窄 Image2 提供的范围。落选原因是 entitlement 收窄的是部署已配置的取值集合，而维护在没有任何部署改动时就会变化；供应商每次关闭或恢复线路都要重写角色文件。运营商的决定仍然由 entitlement 承载。

**检查失败时拒绝生成。** 缺证据时拒绝可以避免计费。落选原因是目录接口属于供应商页面而非状态 API，其响应字段会在没有通知的情况下变化；只要该页面读不到就使产品无法生成，等于把供应商的故障换成我们的故障。

**为公告新增 Session 事件或 session 投影。** [选项级 entitlement](../architecture/2026-09-13-option-level-entitlements.zh.md) 通过 session 投影到达客户端。此处落选原因是观察属于 Host 级、对所有会话相同、并且从不进入模型请求，因此持久事件只会为每个会话重复记录同一行。模型可见的事实是拒绝本身，消费工具已记录的错误结果足以重建它。

## 验证

[`tests/catalog.spec.ts`](../../../../packages/media/grsai-model-status/tests/catalog.spec.ts) 固定可接受的关闭标记、排除文本与视频行、以及被拒绝的含糊响应。[`tests/plugin.spec.ts`](../../../../packages/media/grsai-model-status/tests/plugin.spec.ts) 固定启动检查与 09:00、13:00、16:00 及次日检查、只阻止配置的线路、检查失败与观察过期回落到未知并随后恢复、卸载移除准入与计划检查、中止进行中的检查且没有迟到通知，以及卸载完成后到达的目录读取被丢弃。它还拒绝每项无效配置——非 HTTP 或内嵌凭据的 URL、超出 `HH:mm` 的时间、空日程、`Intl` 无法解析的时区、超出 Node 定时器预算的取值——并拒绝不携带说明的公告。[`tests/loader.spec.ts`](../../../../packages/media/grsai-model-status/tests/loader.spec.ts) 用本地目录和模拟模型服务在交付的 `headless` profile 下启动 `apps/cli`，断言一次目录读取、零次 generate 请求，并由仅用于测试的 observer 插件捕获内核返回的拒绝消息。

在拥有方消费侧，[`image-generation.spec.ts`](../../../../packages/media/image-generation/tests/image-generation.spec.ts) 在任何 fetch 之前拒绝准入，并在监听器卸载后恢复 waterfall；[`image2-mode.spec.ts`](../../../../packages/media/image2-mode/tests/image2-mode.spec.ts) 在发布的 Remote 方法列表中列出 `modelStatus`，未挂载监控时读为 `null`，挂载后返回该观察；[`remote-events.host.spec.ts`](../../../../packages/api/remotes/tests/remote-events.host.spec.ts) 向两个读取方转发 `grsai-model-status/changed`；[`composer.client.spec.tsx`](../../../../packages/client/ui-image2/tests/composer.client.spec.tsx) 渲染 chip 上与被禁用菜单行里的公告，并保持未知线路仍可选择；它的 seat 用例驱动发布出去的 source 走完第一次挂载读取、共享这份观察的第二个 seat、被拒绝的 Remote 结果把上一次观察标为未知、首次读取就被拒绝时不留观察，以及一个在更新读取之后才回答的迟到结果。[`snapshots/session/grsai-model-maintenance`](../../../../snapshots/session/grsai-model-maintenance/snapshot.yml) 无密钥回放这份手工编写的组合，[能力 seam 表格](../../../../docs/capability-seams.zh.md) 记录 `ctx.grsaiModelStatus` 的提供方与消费方。

## 后果

经由共享内核的新生成现在要经过一条监听器链，任何挂载的插件都能注册；`image-generation` 文档写明拒绝行为与唯一不受影响的 `resume` 路径。两次检查之间开始的维护窗口只在下一次检查时才被拒绝，而供应商未发公告的维护窗口保持不可观察——每天三次读取是部署的选择，不是保证。

Host 重启会丢失观察并在启动时重新读取目录，因此可用性的空档代价是一次检查，而不是上一条公告的存活时长。Image2 选择器的禁用行只是内核所执行拒绝的呈现，所以渲染出过期状态的客户端仍然无法为已关闭的线路付费。

没有任何默认组合挂载监控：`apps/cli/config/examples/grsai-model-status/cordis.patch.yml` 是可选 overlay，已交付的 profile 与 bundle 都不挂载它，因此默认组合、它的快照以及其他供应商保持不变。[图片生成与 Image2 的记录](2026-08-21-generate-image-and-image2-mode.zh.md)仍是供应商接口的拥有记录；它的 `isError` 取值集合现在还包含被拒绝的准入。
