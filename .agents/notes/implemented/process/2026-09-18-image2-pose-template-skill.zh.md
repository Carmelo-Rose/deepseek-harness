# Agent Note: Image2 摆拍模板的作法固化成 skill，两个脚本分开落地

Status: implemented

[English](2026-09-18-image2-pose-template-skill.md) | 中文

## Problem

返工 `tpl-scarf-fold` 的母版（见[素坯母版那份笔记](../bug-fix/2026-09-18-image2-scarf-neutral-pose-masters.zh.md)）产出的是一套方法，不只是四张图。有三条结论花了三轮聊天加两轮厂商调用才试出来，而且都无法从提交进仓的产物里反推出来：

- 成品商拍图不能当母版。它要求模型在一次调用里先擦掉一种图案再画上另一种，结果每次都向母版自带的图案漂移。只有不带图案的素坯才成立。
- 做这张素坯时，把请求措辞成「生成」或「编辑」都会失败——两者都在邀请重新合成，而重新合成必丢折叠几何。只有修图框架保得住。
- 为了给目标颜色而附一张视觉样板，会让模型连样板的摆法一起抄走。颜色只能以 hex 文本的形式进入提示词。

归一化规则同样无法反推：必须补边、绝不裁切，否则流苏和下摆就没了；必须重编码，否则合成图自带的 C2PA 清单会把内联模块撑到三倍。而这次的打包本身是用 `System.Drawing` 做的——那是 Windows 专有 API，不能当作提交进仓的可复现路径。

换下一个品类——另一种面料、另一组摆法——这些全都要重踩一遍。

## Decision

这条工作流以 skill 的形式落地，即 [dsh-add-image2-pose-template](../../../skills/dsh-add-image2-pose-template/SKILL.md)，而不是一篇 cookbook 文档。它是一条流程：开头有一个判定闸口（「这个品类能不能把外观与几何干净切开？」），中间有一副固定的提示词骨架，步骤顺序本身的违反就是真实的失败模式。这正是 skill 被加载的理由——`docs/cookbook/` 里的页面是给已经知道自己需要它的作者读的，而最需要这些规则的人，恰恰是不知道这些规则存在的人。品类相关的材料——四段填好的围巾提示词、色号、母版与业务图的对应——放在 `references/scarf-fold-case.md`，让 skill 正文保持品类无关。

两个脚本按**性质**而不是按主题拆开：

- 打包器 [packages/client/ui-image2/scripts/author-pose-master.ts](../../../../packages/client/ui-image2/scripts/author-pose-master.ts) 是确定性的，产出是提交进仓的源码。这使它成为一个生成器，而生成器就该落在它生成进去的那个包旁边，照 [product-pipeline/scripts/author-template.ts](../../../../packages/media/product-pipeline/scripts/author-template.ts) 的先例。它接门禁：[tests/author-pose-master.spec.ts](../../../../packages/client/ui-image2/tests/author-pose-master.spec.ts) 被默认 lane 的 `packages/*/*/tests/**/*.spec.{ts,tsx}` 收进去，断言补边后比例精确、原图像素零丢失、输出 JPEG 不含 EXIF/ICC/C2PA、以及生成的模块文本形状。
- 厂商驱动 `.agents/skills/dsh-add-image2-pose-template/scripts/neutralize-master.mjs` 要 key、按次计费、每次跑出来都不一样。它身上没有任何东西可以断言，所以留在 workspace 之外、CI 之外，跟记录它的那份 skill 放在一起——先例是 [record-browser-gif](../../../skills/record-browser-gif/SKILL.md)，它的 `scripts/encode_gif.py` 出于同样的理由待在 skill 目录里。

打包器用 `sharp`，作为 `ui-image2` 的 `devDependency` 加入——这个包此前零运行时依赖，而 devDependency 不进产物。`sharp` 替掉 `System.Drawing`，让打包路径在本仓库构建的每个平台上都能跑。

## Verification

`vitest run packages/client/ui-image2/tests/author-pose-master.spec.ts` 十条断言全过。拿四张已提交的母版重跑打包器，产出为 864×1152 的 JPEG，不含 EXIF、ICC、XMP，也没有 JUMBF 盒；每个模块 163–177 KB，对比已提交的槽位 1–3 的 157–172 KB（槽位 0 仍是原生 1102×1427，当前 284 KB，打包后 168 KB）。字节刻意不与已提交的一致——已提交那套是 `System.Drawing` 编码的；这是属性与视觉验证，不是 diff 验证。槽位 0 是唯一一张原本不是 3:4 的，补边加在上下两侧，用的是采样出来的背景色，流苏完整。

`pnpm run doc-sync` 与 `verify-md-links` 覆盖 skill 的相对链接和这份 Agent Note 的中英配对。

## Alternatives considered

**写成 `docs/cookbook/` 页面。** 否决：cookbook 页面记录的是契约，读者是已经知道自己需要它的人。这份内容是一组陷阱，它的价值在于「第一次动手之前就被加载」，而那正是 skill 触发机制的职责。

**两个脚本都放进包里。** 否决：一个要 key、计费、非确定性的脚本坐在 `packages/*/*` 里，会引诱后来的人给它接门禁；而一个没接门禁的脚本夹在一堆接了门禁的脚本中间，读起来像是遗漏。

**两个脚本都放进 skill 目录。** 否决：打包器写的是提交进仓的源码。没有门禁的生成器会漂移，而补边规则和元数据规则恰恰是那种会静默失效的规则。

**中性化那一步用通用图像聊天。** 依据实测否决——三轮下来，中性化做得非常漂亮，但每一次都把围巾重折了，几个不同的摆法一起向少数几个"标准摆法"塌缩。写死的否定指令也压不住。改用已配置的厂商加修图框架，第一次就保住了。

## Consequences

下一个品类从一份写下来的流程开始，围巾这一案也以「可查的实例」而不是「聊天记录」的形式留存。代价是 `ui-image2` 里多了一个 `scripts/` 目录，以及一个新的 devDependency。

这份 skill 不能让产出变正确，它只是移除了已知的失败模式。花纹比例、织纹和流苏仍然需要逐批人工过目——验收清单里是这么写的，而不是暗示存在某个门禁。

skill 自身的内容没有门禁——没有任何东西断言它的提示词骨架仍然与厂商当前的响应方式吻合。厂商行为一变，这份 skill 就会悄悄过期，和任何承载提示词的文档一样。
