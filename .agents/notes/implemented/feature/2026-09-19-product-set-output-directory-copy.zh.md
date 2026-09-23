# Agent Note: 商品套图完成文本附带可复制的成品目录

Status: implemented

[English](2026-09-19-product-set-output-directory-copy.md) | 中文

## Problem

一套商品套图完成后落在 `detailRoot/<relativePath>`——也就是运营的网络盘上（部署 `.env` 里是 `\\192.168.1.99\picture\型麦-得物-品牌\【详情页】-待审`）。[「重试与简短完工文案」的决定](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.zh.md)为了让模型不再复述 `.dsh-images` 暂存转储和逐张主图诊断，把 `job_output` 里的绝对路径全部删掉了。噪声没了，落点也没了：`测试333 套图已完成。` 之后运营手上没有任何可打开的路径，只能在资源管理器里手工翻找。

## Decision

**`job_output` 追加成品详情目录的围栏块，并要求模型原样照抄该块。**

`renderProductSetJobOutput` 仍先渲染原来的一两句中文短句，然后只要 `ProductPipelineResult.publishedRoot` 存在，就追加一行标签（`成品目录：`）和一个 info string 为 `text` 的围栏，围栏里只有一行目录。路径逐字输出：不缩短、不与配置的根拼接、不做任何归一化。

聊天对每个 markdown 围栏都走 `CodeBlock`，其横幅自带复制按钮，所以运营一键就拿到网络盘路径，不必从句子里拖选。目录之所以走围栏而不是正文，全部理由就是这个复用。

只要本次运行发布过至少一个支路就给这个块——完全成功和部分成功一视同仁，都值得去目录里看一眼。没有 `publishedRoot` 的运行（所有支路都失败，或作业在发布前抛错）保持裸句子。

`recoveryRoot` 仍然不给。[09-15 的决定](../bug-fix/2026-09-15-product-set-images-retry-and-brief-copy.zh.md)隐藏它是因为它属于暂存（`.dsh-images/<workflowId>`），暂存至今仍不是交付物。

`product_set` 的 description 带上配套指令：把 `成品目录` 块原样照抄进回复，放在最后；绝不改写、缩短、翻译或重排路径，也绝不用散文替代该块。没有这条指令，模型会改写路径或丢掉围栏，复制按钮就不会出现。

## Alternatives considered

**保持文本无路径，让运营自己找目录。** 否决：详情根是挂着上百个货号的网络盘，而这次运行本来就知道确切目录——它在白白丢掉。

**把路径内联进句子。** 否决：markdown 正文文本没有复制入口，运营只能拖选，而中文目录名很容易选歪。

**在 Web 客户端做一张商品套图结果卡片，自带复制按钮。** 暂时否决：`packages/media/ui-product-pipeline` 只发了一个输入区 chip，做卡片需要新的客户端渲染器加 `productPipeline/job-end` 的 Session 事件投影。围栏复用的是已经存在的聊天渲染器，而且直接落在运营真正会读的那条回复里。

**把配置的根映射成盘符。** 否决：部署的 `.env` 本来就是 UNC 路径，输出 `Z:` 形式还要多一个配置项，并且要猜运营机器上映射的是哪个字母。

**详情支路失败时连 `recoveryRoot` 一起给。** 否决：那是后续重试会替换掉的暂存，09-15 隐藏它的理由没有变。

## Consequences

- 运营在聊天里点一下复制就能打开成品目录——不用翻资源管理器，也不用手工抄一段中文路径。
- `job_output` 多出一行标签和一个三行围栏。模型每次完成运行付一次这部分 token，并留到压缩为止。
- 路径靠模型转述，所以复制按钮的可靠性取决于它是否照抄该块。模型改写就丢按钮；但文本里的路径仍然正确。
- 部分成功的运行现在会给出一个可能只含已发布支路的目录；完成短句本身已经点名了失败支路。

## Testing

`packages/media/tool-product-pipeline/tests/tool.spec.ts` 固定完整文本——短句加围栏——对一次干净运行；逐字节保留 UNC 根；断言没有发布时不出现该块；并继续断言 `.dsh-images` 与逐张主图转储不进入输出。`snapshots/session/product-template-range/tool-schemas.expected.json` 固定模型可见的 `product_set` 描述。
