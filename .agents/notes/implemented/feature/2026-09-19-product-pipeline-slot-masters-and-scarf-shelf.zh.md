# Agent Note: 商品流水线付费槽母版、主配色与围巾货架

Status: implemented

[English](2026-09-19-product-pipeline-slot-masters-and-scarf-shelf.md) | 中文

## Problem

[货架决策](2026-09-14-product-template-brand-shelf.zh.md)只交付了帽子模板包；其正文明确记录围巾货架还缺资产。围巾放大了版式缺口：它们只需要详情图，而本流水线主图分支仍按帽子标定。要创作围巾货架，付费槽模型就必须从 `framing` 生长出更多能力。

任何未来风格都会撞上两个付费槽缺口。配色分配当时覆盖所有付费槽，主拍或摆拍页会继承一个配色，而不是固定主配色。生成页也无法引用固定身份：内核 README 的"无主体库"限制意味着不保证各槽模特一致，而围巾·原模特当时要求每一张模特页都是同一个人。

合成当时只有一种 cover-fit 裁切。围巾版面是按确切页尺寸设计的版式素材，其中的照片必须整张内嵌并垫在版式之下，而不是裁到铺满。

## Decision

`modelSlots[id]` 从 `{ framing }` 扩展为经过校验的 `ProductModelSlot`，四个可选成员都在生成前由模板包校验把关：

- `master: { asset, role: 'pose' | 'person', padToAspectRatio? }` — 资产在校验时读取字节并必须列入哈希清单。母版成为参考图 1，排在商品参考图之前，只提供构图：提示词继续坚持"product fidelity 最高优先级"，商品外观只以商品参考图为准。`role: 'person'` 额外要求保留参考人物、面部、发型、服装、姿态、背景与光线；`role: 'pose'` 要求保留褶皱、机位、背景与光线，但绝不允许母版提供颜色、花纹、织纹、标牌或流苏。`padToAspectRatio` 可把该母版按付费请求所需的标准比例画布发送，并要求母版尺寸等于槽位页裁出的尺寸；[授权本地页决策](2026-10-18-product-pipeline-authored-local-pages-and-padded-masters.zh.md)拥有该几何与其新增的提示段。
- `color: 'distributed' | 'hero'` — 配色分配只覆盖 `distributed` 槽；`hero` 槽固定使用主配色。
- `photo: { left, top, width, height, background, overlay? }` — 用 contain 模式把照片放进页面区域，铺在给定底色上，再叠加一张与页面等大的版式素材；overlay 资产列入哈希清单且必须与槽位页面尺寸完全一致。此模式不裁切生成照片。没有 `photo` 时，旧版 cover-fit + 边框外扩路径不变。
- `identityFrom: '<页码>'` — 指向另一张付费人物页，把它的成品 JPEG 作为本页的参考图 1；[生成页身份决策](2026-09-20-product-pipeline-generated-page-identity.zh.md)拥有该决策、它的两轮次序与失效规则。

`buildModelPrompt` 在存在母版时把商品参考起点移到图 2 并前置一段母版说明；没有母版时提示词与旧版商品优先形态逐字节一致。`validateTemplateBundle` 还要求：声明 `master` 或 `photo` 的槽必须存在 detail 设计，拒绝越界照片区域、无法读取的母版、缺失的清单条目和尺寸不符的 overlay；`careAsset`/`careHeight` 改为可选，只有当存在 `care-tiled` 槽时才强制（围巾模板没有平铺展示页）。

型麦围巾模板包 `scarf-original-v1` 与 `scarf-new-model-v1` 不再随仓库打包。详情页仍可声明 `master` 与 `photo`。

## Alternatives considered

**不给 hero 页特殊配色，让所有槽都参与分配。** 否决：主拍或细节页会取到非主配色，与相邻的主配色摆拍页打架。

**把生成模特图复用作后续页的身份（每槽主体）。** 本决策内否决，[后来以 `identityFrom` 落地](2026-09-20-product-pipeline-generated-page-identity.zh.md)，因为出现了没有自带人物的风格：本决策不承诺跨页身份，只有外部母版才能让商品参考图继续充当外观的唯一定夺者。README 限制从"禁止身份参考"改为"逐页人物母版，或被 `identityFrom` 指定的付费人物页，都可以提供身份参考；不保证各槽模特一致"。

**把母版混进商品参考集合。** 否决：商品保真条款会把人物的服装与颜色当成商品依据；母版必须前置并明确对外观不负权威。

**只保留一条渲染路径，让创作者用旧裁切仿制版式。** 否决：版式 overlay 是按页设计的精确素材，通用 cover-fit 无法尊重其版面，因此照片区域＋页面等大 overlay＋精确尺寸校验单独构成一条合成路径。

**不问母版与 overlay 字节就信任创作者。** 否决：越界区域、坏母版和错尺寸 overlay 会无声地毁掉页面；校验现在解码这些资产并响亮失败。

## Consequences

- 围巾页走 contain 照片区域、垫在版式 overlay 之下的合成路径；帽子旧槽保持 cover-fit 边框外扩路径不变。
- 配色只分配到非 `hero` 的人像槽。`hero` 页自动退出 `allocateModelSlots` 的输入，不占用任何排位。
- 固定信息页逐字节复制并写入 `manifest.json`。页上的文案是固定的业务输出，不参与模型可见的生成。
- `validateTemplateBundle` 现在解码母版与 overlay 资产，`listTemplates` 对声明它们的模板包要多付出一次 sharp 解码。
- 人物参考永不提供商品的颜色、花纹、织纹、标牌或流苏。用来说明母版和已生成人物身份的围巾示例模板包不再随仓库打包。
- 详情发布按 `workflowId` 区分恢复目录，同一货号的两个 workflow id 互不相混。

## Testing

`packages/media/product-pipeline/tests/slot-masters.spec.ts` 覆盖母版角色、hero 排除、照片区域合成与校验拒绝（未验证资产、越界照片、错尺寸 overlay、坏母版）。`detail-publication.spec.ts` 分隔两个 workflow id 的恢复目录。`templates.spec.ts` 断言删除后仍在的货架计数。`product-template-range` 会话快照第 4 代以 `hat-closeup-ulzzang-v2` 重放，第 3 代使用 `scarf-universal-v1`。