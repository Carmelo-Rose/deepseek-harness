# Agent Note: Product-set success delivered by the result card without a completion notice

Status: implemented

[English](2026-11-18-product-set-success-card-delivery.md) | 中文

## Problem

路径交付的成功商品套图曾把同一路径交付三次：由 `productPipeline/job-settled` 渲染的结果卡、`tool-jobs` 完成通知行、以及被唤醒的模型轮——后者的全部回复就是同一段原样路径围栏。汇报轮重发整段会话上下文（数万 token），却只补充了卡片早已展示的内容；操作员把多出的状态行和代码块视为卡片复制／预览动作之外的杂乱。

[不轮询完成决策](2026-08-27-product-set-no-poll-completion.zh.md)拥有启动 → 通知 → `job_output` 路径，[图片重试与简短文案决策](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.zh.md)拥有简短完成文案；两者都未预见结果卡成为完整的成功交付。

## Decision

`ProductJobs` 接收 `notifyOnSuccess` 构造参数；内核传入 `delivery === 'download'`。该参数为 false 时，`pendingCompletions` 排除 `settled.overall` 为 `succeeded` 的结算，持久完成重放因此不会为其排队通知或唤醒：Session 结算事件及其结果卡是唯一的成功交付。下载交付保留通知，因为 `成品下载` ZIP 行是操作员唯一的凭证；部分成功、失败与取消结算保留通知，因为模型必须汇报未完成工作。

`product_set` 描述与启动回执渲染声明：共享目录交付的成功运行把路径显示在结果卡上、不发完成通知，并禁止承诺后续汇报；确认示例为「开始做了，完成后结果卡会显示成品路径」。非成功结果仍通知并用 `job_output` 收集一次。成功运行的 `job_output` 读取仍返回[输出目录决策](2026-09-19-product-set-output-directory-copy.zh.md)拥有的原样路径围栏，操作员后续追问仍可在同一会话回答。

## Alternatives considered

**仅在 Web 呈现层隐藏围栏与通知行。** 否决：模型往返及其 token 成本仍在，且隐藏别家插件的助手文本需要给 `ui-chat` 新增跨插件呈现机制。

**全部署设置 `completionDelivery: 'quiet'`。** 否决：它把每种任务的通知推迟到下一次用户输入，并在之后注入无关轮次。

**结算时预先确认 `noticeAck`。** 否决：它把通知确认标记挪用于一条从未存在的通知；outbox 查询才是外部提供方被认可的通知策略点。

## Consequences

- 成功套图只花一个模型轮（启动确认）而非两个；转录止于结算事件与卡片。
- 失败汇报不变：通知、`job_output`、失败数量与安全重试指引仍到达模型与聊天。
- 模型不再承诺不会来的后续；操作员之后追问仍可通过 `job_output` / `job_list` 拿到路径。
- 成功运行的录制会话失去通知 `user/message` 与 inbox splice 事件；刷新后的快照固定更短的日志。

## Testing

`packages/media/product-pipeline/tests/product-jobs.spec.ts` 固定成功、部分成功与失败结算跨重启的 outbox 过滤。`packages/media/product-pipeline/tests/cloud-product-composition.spec.ts` 固定成功恢复后无通知且 inbox 为空，以及失败恢复后的通知重放。`packages/media/tool-product-pipeline/tests/tool.spec.ts` 固定描述与启动回执措辞。`snapshots/session/hat-detail-order`、`scarf-pierre-detail`、`product-template-late-accepted-recovery` 固定无通知的成功日志。