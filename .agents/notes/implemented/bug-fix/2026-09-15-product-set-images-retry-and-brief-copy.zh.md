# Agent Note: 商品套图详情页三次重试与简短完工文案

Status: implemented

[English](2026-09-15-product-set-images-retry-and-brief-copy.md) | 中文

## Problem

`range=images` 的商品套图只要有详情页没齐，后台任务仍会结算。随后 `job_output` 会倒出 `recoveryRoot`（操作者能看见的 `<商品>/.dsh-images/<workflowId>` 暂存树）、槽位 id、哈希和逐张主图诊断。模型把这堵字墙转述给用户，而不是把任务接着跑到可以替换 `images/`，对话读起来像失败说明书，而不像一次套图。

[工具化决策](../feature/2026-08-26-product-pipeline-agent-tool.zh.md)已经要求完成结果对模型可见。[禁止轮询决策](../feature/2026-08-27-product-set-no-poll-completion.zh.md)已经禁止忙轮询。两者都不负责同一次 run 内的页重试，也不负责完工句子该有多短。

## Decision

**缺页在同一次 `run` 内连续试三次。** `runImagesBranch` 对一次付费 generate 或一次非付费拼版最多尝试 `DETAIL_SLOT_ATTEMPTS`（3）次，然后才记入 `failedSlots`。已成功的页面仍积在 `.dsh-images/<workflowId>`，整套齐了才替换 `images/`。内核不会另开一个 `product_set` 任务；除非操作者要求，模型也不得另开。

**`job_output` 是一两句中文短句。** 成功是 `{relativePath} 套图已完成。` 三次仍失败则写简短原因（厂商超时、页面不齐），不提 `.dsh-images`、`recoveryRoot`、暂存路径、槽位清单或逐张主图字段。[「成品目录可复制」的决定](../feature/2026-09-19-product-set-output-directory-copy.zh.md)后来重新放回了唯一一条绝对路径——已发布的详情目录，以可复制的围栏块附在后面——此处其余省略全部保留。全部支路抛错时按同样方式映射。启动确认告知模型：共享目录交付的成功运行由结果卡交付路径、不发完成通知，并对用户只说一句短话，例如「开始做了，完成后结果卡会显示成品路径」；非成功结果仍通知（[成功结果卡交付](../feature/2026-11-18-product-set-success-card-delivery.zh.md)）。

Host 的 `ProductPipelineResult.recoveryRoot` 仍供暂存与测试使用，不是模型面路径。

## Alternatives considered

**把重试留给后续带 `onlySlots` 的 `product_set`。** 否决：正是这条路造出了长失败回合。同一次 run 内重试能复用已暂存页面，并且时钟上仍是一个任务。

**`images/` 换不掉时把 `.dsh-images` 当作交付物。** 否决：操作者只要网络盘上已发布的 `images/` 树。暂存保持隐藏（含 Windows 上的 `attrib +h`）。

**失败时问用户：重试 / 跳过 / 停止。** 第一次失败否决：任务本身就要许多分钟；瞬时厂商错误后再停下来问，等待更糟。三次用尽后仍给出原因，操作者再决定。

**保留英文技术摘要，只缩短工具描述。** 否决：模型会转述 `job_output`。摘要一长，对话就长。

## Consequences

- 一次瞬时厂商失败不再让任务在第一次 generate 后结束；同一页可以在第二次或第三次成功，并仍发布 `images/`。
- 三次失败后对话可以说 `sku-1 详情图没生成成功：timeout。`，不再出现 `.dsh-images`。
- 操作者主动要求时，同会话 `onlySlots` 重试仍可用；它不再是默认恢复路径。
- `imageGeneration` 的厂商 `maxAttempts` 仍作用于每一次 generate，因此一次列入失败的页面可能已经计费了若干次厂商尝试。

## Testing

`packages/media/product-pipeline/tests/pipeline.spec.ts` 覆盖 `onlySlots: ['04']` 上三次 generate 用尽，以及第三次成功。`packages/media/tool-product-pipeline/tests/tool.spec.ts` 固定中文短句完工文本，并断言 `.dsh-images` 与逐张主图转储不进入 `job_output`。`snapshots/session/product-template-range/tool-schemas.expected.json` 固定模型可见的 `product_set` 描述。
