# Agent Note: 商品流水线用已完成的付费人物页做身份来源

Status: implemented

[English](2026-09-20-product-pipeline-generated-page-identity.md) | 中文

## Problem

[围巾货架决策](2026-09-19-product-pipeline-slot-masters-and-scarf-shelf.zh.md)只给付费槽留了一条携带人物的路：`role: 'person'` 的 `master` 资产，写进模板包、列入 `manifest.json` 哈希清单、在校验时读取字节。该决策考虑过"把生成页复用作后续页身份"，并否决了它，理由是只有外部母版才能让商品参考图继续充当外观的唯一定夺者，而内核不做跨页身份承诺。

这个否决把"没有自带人物"的风格留在了门外。`scarf-sweet-model-v1` 正是其中之一：客户给的是围巾，不是模特，而目标观感——甜美亲和的成年东亚女性、暖白棚拍——本身就是生成目标。没有人物参考，每一张人物页都会重新发明一张脸，六张人物页读起来就是六个人，这套图也就丢掉了它唯一要交付的东西。补一张人物母版也不可行：这个风格没有可提交的照片，而把一张生成的脸当作模板包资产提交，等于把某一次供应商输出冻结进包里。

## Decision

`modelSlots[id]` 接受第四个可选成员 `identityFrom: '<两位页码>'`，指向另一张付费人物页，把它的**成品 JPEG** 作为本页的参考图 1。

`loadProductTemplate` 在任何生成之前校验每一条声明：本页与来源页都必须是详情设计里的付费 `model` 页，来源页必须存在于 `modelSlots`，本页不得指向自己、不得经由自身声明了 `identityFrom` 的来源页形成链、不得声明 `master`、不得是 `color: 'hero'`。任何违规都抛 `product-pipeline: invalid identity source for page <id>`。因此人物参考永远是一张付费人物页，永远不是模板包资产、不是链、也不是已经占用参考图 1 的页面。

`runImagesBranch` 分两轮生成：先跑被其他页引用的页，再跑其余页。后续页把 `<staging>/<baseName>_<来源页>.jpg` 当作唯一的母版路径，供应商因此拿到的是已交付的字节而不是重新编码过的资产；它的提示词追加一段`【人物一致性 · 参考图1】`，把参考限制在脸型、五官、肤色、年龄感与发型，同时让商品保真继续落在图 2 及之后。来源页不在本轮记录里的后续页会以 `person reference page <来源页> is incomplete; retry it with this page` 失败，且不消耗付费调用；来源页不在发布记录里的已完成记录会被丢弃，后续页因此重新生成而不是被复用。

`openDetailPublication` 接受 `identitySources`（后续页到来源页），当来源页未完成时删除已完成后续页的记录与 JPEG，因此人物参考一旦丢失或损坏，其后续页会被持久地判为失效。`runProductSet` 传入这张映射，并把 `onlySlots` 扩展为包含所选来源页的全部后续页，因此重做已发布的人物也会重做建立在它之上的所有人物页。

型麦／围巾货架上架 `scarf-sweet-model-v1`（围巾·甜美同模特（实验）），沿用其他围巾模板包的十三页、12 次付费生成形态。第 01 页确定人物，04、05、08、09、10 页沿用它。

## Alternatives considered

**保留本决策的否决，只交付母版式身份。** 否决：甜美风格没有可提交为母版的自带人物，货架就根本交付不了这个风格。先前的理由完整保留——人物参考对商品外观仍然不负权威，商品仍在图 2 及之后。

**为该风格创作一张人物母版资产。** 否决：这会把某一次供应商输出冻结为带哈希的模板包资产，让它成为未来每次运行的权威，并把"货架生成出来的风格"变成"货架出厂的某张照片"。生成的人物页是单次运行产物，不是货架内容。

**一轮并发生成全部人物页。** 否决：后续页会与来源页抢跑，而并发运行根本没有已完成的 JPEG 可以交给供应商。两轮切分才让这个参考成立，也正是它让来源页失败时后续页在花钱之前就停下。

**引用来源页的请求而不是它的成品字节。** 否决：供应商接受的是参考图而不是提示词，成品 JPEG 是唯一忠实的身份参考；这也是来源页必须先完成的原因。

**允许链式引用，让后续页也能当来源页。** 否决：一次失败会沿链级联，轮数要按链长增长，而且每跳一次都会离第一个人更远。校验拒绝任何自身声明了 `identityFrom` 的来源页。

**允许 `identityFrom` 落在 `hero` 或 `master` 槽上。** 否决：`hero` 页固定主配色以便与摆拍和细节页一致，而 `master` 已经占用参考图 1——一页不能有两个互相竞争的身份来源。

## Consequences

- 没有自带人物的风格现在也能有跨页身份。它仍需人工验收，文档中写作风格示意而非保证。
- 付费 run 不再能完全并行：身份来源页先跑，整轮墙钟时间增加来源页的耗时。实况验收用例为两次串行供应商调用预留十一分钟。
- 人物身份成为页面之间的持久依赖：来源页 JPEG 缺失或损坏会让后续页的记录与图片失效，恢复运行时重新生成它们，而不是把一张新脸混进旧套图。
- 重做已发布的来源页会连带选中它的后续页，被替换的人物因此会贯穿整套图。
- `identityFrom` 仅限付费槽，且与 `master` 互斥；信息页永远不能充当人物来源。
- 人物参考仍然不提供商品外观、花纹、织纹、标牌或流苏。

## Testing

`packages/media/product-pipeline/tests/slot-masters.spec.ts` 覆盖校验矩阵——来源缺失、自引用、链式来源、信息页、hero 页、与母版冲突。`packages/media/product-pipeline/tests/scarf-templates.spec.ts` 钉住后续页提示词、参考图 1 字节、复用保留来源页的重试，以及来源不可用时的失败原因。`packages/media/product-pipeline/tests/detail-publication.spec.ts` 覆盖持久失效与恢复运行。`packages/media/product-pipeline/tests/loader-composition.spec.ts` 对 mock 供应商 HTTP 发布模板包并断言重试的付费调用增量。`packages/media/product-pipeline/tests/templates.spec.ts` 与 `packages/media/ui-product-pipeline/tests/product-pipeline.client.spec.tsx` 覆盖货架条目。`packages/media/product-pipeline/tests/scarf-identity-live.e2e.ts` 是对真实供应商的按需实况验收。
