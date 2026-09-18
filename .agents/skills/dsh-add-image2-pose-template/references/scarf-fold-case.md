# Reference case: `tpl-scarf-fold`

The worked instance behind [the skill](../SKILL.md). Four masters, four poses, one send. Shipped modules: [scarf-fold-pose.ts](../../../../packages/client/ui-image2/src/client/scarf-fold-pose.ts), [scarf-fold-pose-coil-band.ts](../../../../packages/client/ui-image2/src/client/scarf-fold-pose-coil-band.ts), [scarf-fold-pose-roll-collar.ts](../../../../packages/client/ui-image2/src/client/scarf-fold-pose-roll-collar.ts), [scarf-fold-pose-knot.ts](../../../../packages/client/ui-image2/src/client/scarf-fold-pose-knot.ts). The decision record is [the neutral-blank note](../../../notes/implemented/bug-fix/2026-09-18-image2-scarf-neutral-pose-masters.md).

## The palette

Category-specific. A different fabric wants different values; the *structure* — base / lit / shadowed / backdrop, all as hex text, never as an attached sample — is skeleton.

| Role | Hex |
|---|---|
| Fabric base | `#B29F91` |
| Lit face | `#C4B3A6` |
| Shadowed face | `#8E7C6E` |
| Backdrop | `#F0E6D8` |

Slot 0 shipped from an earlier, cooler pass and reads a touch lighter and greyer than the other three. It kept its proven bytes rather than being re-run.

## Slot order and what each master is

Slot index matches `baseImages` order, matches the pose order named in the template prompt.

| Slot | Pose | Module constant | Business reference |
|---|---|---|---|
| 0 | 环扣横压摆 · loop press | `SCARF_FOLD_BASE_IMAGE` | A single soft loop at the top, one wide band pressed horizontally across the loop's base, both hems falling straight and parallel, fringe combed straight |
| 1 | 环扣盘绕摆 · coil band | `SCARF_FOLD_POSE_COIL_BAND` | A fuller multi-turn coil at the top, a band crossing over its base, the two hems fanning wider than slot 0, fringe splayed |
| 2 | 卷领垂幅摆 · roll collar | `SCARF_FOLD_POSE_ROLL_COLLAR` | A rolled collar tube across the top with no open loop, two flat panels hanging straight down, long dense fringe |
| 3 | 环扣结摆 · knot | `SCARF_FOLD_POSE_KNOT` | A real knot at the top, the two tails draping asymmetrically, fringe ending at different heights |

Slots 0 and 1 are the same pose family — a loop with a cross-band — differing in loop tightness and hem spread. They stayed distinct slots because the four supplied references are the deliverable.

## The four prompts

Each was sent alone with its own pose's geometry source and nothing else attached. Segment numbering follows [the skeleton](../SKILL.md#the-retouch-framing-prompt-skeleton).

### Segment 1 — retouch framing (skeleton, identical in all four)

> 这是一张需要修图的产品照。请当作 Photoshop 修图来处理，不要重新构图，不要重新生成。只做一件事：把布面的颜色替换掉，就像在原图上叠一层纯色图层、同时完整保留下层的明暗关系那样。原图每一个像素位置上的造型都必须留在原处。

### Segment 2 — form preservation (category- and pose-specific)

Slot 0 · 环扣横压摆:

> 造型必须逐处保留：顶部是一个柔和的单环扣，环内留有可见的开口；一段宽布面横向压过环扣根部，压带的上下边缘位置不变；两条下摆并排垂直落下，间距与长度不变；流苏平直梳理，根数、长度与排布不变。不要收紧环扣，不要把它改成结，不要把两条下摆改成不对称的垂坠，不要改成卷领。

Slot 1 · 环扣盘绕摆:

> 造型必须逐处保留：顶部是多圈盘绕的环扣，可见每一圈的前后叠压顺序；一段布面横向压过盘绕根部；两条下摆向外张开，张开角度与幅宽不变；流苏散开，散开形态不变。不要把盘绕收成单环，不要打结，不要把下摆改成平行垂直。

Slot 2 · 卷领垂幅摆:

> 造型必须逐处保留：顶部是一条横向的卷领筒状结构，没有任何开口环扣；两片平整的布幅笔直垂落，中缝位置不变；流苏长而密集，长度与密度不变。不要把卷领改成环扣，不要打结，不要让布幅张开或摆动。

Slot 3 · 环扣结摆:

> 造型必须逐处保留：顶部是一个真实打上的结，结的每一股走向与叠压顺序不变；两条尾幅非对称垂落，各自的宽度、角度与终点高度不变；两侧流苏收在不同高度。不要把结松开成环扣，不要把两条尾幅改成对称平行。

### Segment 3 — removal (category-specific)

> 必须彻底去除：所有格纹与任何图案，以及任何织唛、吊牌、水洗标或标识。这包括夹层内部、内侧反面、以及某一层布面被重绘后重新露出来的那部分布面——这些位置同样不得残留原图案的任何痕迹。

### Segment 4 — replacement (category-specific values, skeleton structure)

> 替换为：单一纯色羊绒布面，主色 `#B29F91`，受光面 `#C4B3A6`，背光面 `#8E7C6E`。保留原图的绒毛质感与细腻织纹，让布面仍然读作羊绒而不是平涂色块。流苏保持原有的捻绳结构与长度，颜色与布面同色系，不要变成平面色条。

### Segment 5 — background and forbidden list (skeleton structure)

> 背景为纯净的米白色 `#F0E6D8`，光位与原图一致，柔和顶侧光，阴影方向不变。输出中不得出现：吊牌、水洗标、织唛、logo、任何文字、任何道具、第二件商品。

## What the rework changed

Before: three of the four masters were catalog photographs of *other* scarves, each with its own plaid and two with woven brand labels. Asking the model to reproduce the operator's product on such a master means erasing one plaid and painting another in one pass. Pattern scale and color pulled back toward the master's own check, the master's label survived into the output, and four different backdrops — cream, grey, white, light grey — made one send read as four separate shoots.

After: all four are neutral blanks on one backdrop under one light, differing only in fold geometry. Every slot now poses the task slot 0 had already proved solvable — paint a pattern onto blank cloth.

Route that failed: three rounds through a general-purpose image chat. Neutralization was excellent and geometry was wrong every time — each attempt collapsed toward a small set of canonical scarf poses, flattening the rolled collar and tightening the open drape into a knot. Explicit negative instructions did not hold it.

Route that worked: the retouch framing above, sent to the configured vendor. It held the fold structure on the first attempt for both poses the chat route could not.
