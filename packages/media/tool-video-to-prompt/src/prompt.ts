/**
 * The reverse-engineering instruction sent with every `video_to_prompt`
 * request, assembled from a pinned Chinese core, the optional English half,
 * and the appended production sections.
 *
 * Two kinds of text live here and are not interchangeable. The opening
 * paragraphs, the shot-breakdown table, the style summary, the reusable
 * prompt paragraph, and the whole English half are migrated verbatim from the
 * Mono Chrome extension's `VIDEO_OMNI_PROMPT` (`src/popup/config.js`), where
 * they were validated against real short-form video: treat them as pinned
 * model-facing text and do not paraphrase them. The appended sections and the
 * view suffixes are this repository's own wording, added for segmented
 * generation handoff
 * ([rationale](../../../../.agents/notes/implemented/feature/2026-09-06-video-to-prompt-migration.zh.md)).
 *
 * The wire protocol fixture asserts the first line verbatim, so it is pinned
 * twice over.
 * @module @deepseek-ai/dsh-tool-video-to-prompt
 */

/**
 * Pinned opening: the analyst role, the evidence it must cover, and the goal
 * the whole answer serves. Ends before any structural marker so both the
 * Chinese-only and the bilingual assembly can follow it.
 */
const PREAMBLE = `你是一名专业短视频拉片与 AI 视频复刻专家。请完整理解用户上传视频的画面、镜头语言、人物动作、场景细节、字幕/可见文字、背景音乐、旁白、音效及音画配合关系。禁止基于单帧猜测；无法识别的音频请注明"未检测到"，不要编造内容。

你的输出目标是：让人仅凭这份分析就能用 AI 工具精准复刻该视频。`

/**
 * The Chinese sections, in output order: the three pinned migrated sections
 * followed by the appended production sections. The reusable prompt stays
 * adjacent to the summary so the result card's summary block keeps the exact
 * currency it copied before the appended sections existed; everything after it
 * is lifted into its own metadata field instead.
 */
const CN_SECTIONS = `## 逐镜头拉片
每行对应一个完整镜头，按时间顺序覆盖全片，不遗漏任何剪辑点。使用 Markdown 表格，列定义如下：

| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |

- **镜号**：序号
- **景别/角度**：如"特写/正面"、"中景/仰视"
- **运动**：镜头运动方式，如"固定"、"手持微晃"、"缓慢推进"
- **画面内容**：精确描述人物外貌/动作/表情、场景空间、可见文字/字幕、道具，细节越具体越好（用于 AI 复刻）
- **音频**：BGM节拍/人声旁白原文/音效，注明与画面的同步关系
- **时长(秒)**：该镜头持续秒数

## 总结
**画面风格：** 描述整体色彩基调、光线类型、构图规律、剪辑节奏、转场方式、景别变化逻辑、视觉氛围。
**音频风格：** 描述 BGM 曲风/节奏/情绪弧线、旁白语气与语速、音效类型，以及音画同步的关键规律。
**人物与场景锚点：** 描述主体人物固定特征（发型/服装/妆容/道具）和场景固定元素，供 AI 生成时保持一致性。

## 可复用视频生成提示词
输出一段结构完整的中文提示词，可直接粘贴进 Sora、可灵、即梦等 AI 视频工具。必须包含：主体描述（人物外貌/动作）、场景（空间/背景/光线）、镜头语言（景别/运动/剪辑节奏）、色彩风格、音频风格。格式为连贯自然语言段落，不要用列表。凡是使用者可能要换掉的主体，用占位符指代而不要写死：商品写 <商品>，人物写 <人物>。占位符之外，把要保留下来的结构写具体——镜头顺序、运镜、光线、色调、剪辑节奏都是复刻时不该变的部分。

## 口播文案
一行一个镜头，格式为 \`S<镜号>：<原话逐字转录>\`，镜号与拉片表严格一致。
- 只转录人声：旁白、口播、对白、画外音。BGM、音效、环境声留在拉片表的音频列，不要写进本节。
- 逐字转录，保留原话的语序、口语词和重复，不要改写、不要润色、不要转成书面语。
- 该镜头没有人声就写 \`S<镜号>：（无人声）\`。
- 听不清的词标注「（听不清）」，不要猜。
- 全片没有任何人声时，本节只写一行「无口播」。

## 复刻可行性
第一行给整片结论：\`整体可行性：高\`、\`整体可行性：中\` 或 \`整体可行性：低\`，后面紧跟一句理由。
然后逐个列出当前 AI 视频工具难以复刻的镜头，一行一个，格式为 \`S<镜号>：<风险原因> → <建议>\`，建议写「改用原素材」或说明可以怎么降级。
重点判断：真人面部特写与口型、复杂手部动作与手指数量、需要与原物严格一致的商品细节、可读的小字与品牌标志、密集人群、快速运动模糊。
全片都没有高风险镜头时写「无需特别处理」。不要为了凑数编造风险。

## 逐镜头生成提示词
一行一个镜头，格式为 \`S<镜号>：<一句提示词>\`，镜号与拉片表严格一致，不遗漏任何镜头。
每句只写这一个镜头里看得见的东西：
- 写主体的具体状态和正在做的动作，写清可见细节（颜色、形状、位置、材质外观），越具体越好。
- 写这个镜头的景别、机位角度和镜头运动。
- 可能要换掉的主体同样用 <商品> / <人物> 占位。
- 不要写声音、BGM、旁白、字幕，不要写转场，不要写「保持风格一致」这类跨镜头要求——这些由拼接时统一处理。
- 不要只写否定（例如「不是蓝色」），要写出实际是什么（例如「纯黑色，接缝处也是纯黑」）。
- 看不清的地方直接写「运动模糊，无法判断」，不要编造细节。`

/**
 * The pinned English half, migrated verbatim and left at its three original
 * sections. It is emitted only on request: the result card reads the Chinese
 * sections alone, so this half costs output length, latency, and session-log
 * bytes without reaching the user unless they intend to paste it into a
 * tool that wants English.
 */
const EN_SECTIONS = `## Shot Breakdown
One row per shot in chronological order, covering the full video without omitting any cut. Use a Markdown table:

| Shot | Framing/Angle | Movement | Visual Content | Audio | Duration(s) |

- **Shot**: sequence number
- **Framing/Angle**: e.g. "close-up/front", "medium shot/low angle"
- **Movement**: e.g. "static", "handheld slight shake", "slow push-in"
- **Visual Content**: precise description of character appearance/action/expression, scene space, visible text/subtitles, props — the more specific the better (for AI recreation)
- **Audio**: BGM beat/voiceover verbatim/SFX, note sync relationship with visuals
- **Duration(s)**: shot length in seconds

## Summary
**Visual Style:** Overall color tone, lighting type, composition pattern, editing rhythm, transition style, shot scale logic, visual mood.
**Audio Style:** BGM genre/tempo/emotional arc, voiceover tone and pace, SFX types, key audio-visual sync rules.
**Character & Scene Anchors:** Fixed traits of main subject (hair/outfit/makeup/props) and fixed scene elements, for AI consistency.

## Reusable Video Generation Prompt
One complete English prompt ready to paste into Sora, Kling, or similar AI video tools. Must include: subject description (appearance/action), scene (space/background/lighting), camera language (framing/movement/editing rhythm), color style, audio style. Write as a flowing natural-language paragraph, not a list.`

/**
 * The trailing machine-readable block request, with the fence spelled out as an
 * example. Naming the info-string alone was not enough: a live omni call
 * answered with a plain `json` fence, which the parser accepts on content but
 * which the example makes less likely. Aspect is the only fact the model
 * reports here — the shot table already carries every duration, and the
 * grouping is a pure function of those durations, so asking for either would
 * create a second source of truth that can only drift.
 */
const SPEC_INSTRUCTION = '最后，在整份回答的最末尾输出一个代码块，形如：\n```video-spec\n{"aspect":"portrait"}\n```\n围栏语言必须写成 video-spec，不要写成 json。块内是一个 JSON 对象，只有一个字段 aspect，取值 "portrait"（竖屏，画面高大于宽）或 "landscape"（横屏，画面宽不小于高）。这个代码块之后不要再输出任何内容。'

/** The reverse-engineering viewpoint ids, in the order the tool offers them. */
export const VIDEO_VIEWS = ['commerce', 'showcase', 'narrative', 'tutorial'] as const

/** One reverse-engineering viewpoint accepted by the tool's `view` parameter. */
export type VideoView = typeof VIDEO_VIEWS[number]

/**
 * Per-viewpoint emphasis appended after the pinned preamble. Each entry states
 * which of the answer's sections carries the weight for that kind of video;
 * none of them restructure the answer, so the base instruction never branches.
 */
export const VIEW_SUFFIXES: Record<VideoView, string> = {
  commerce: '本视频以带货口播为主。口播文案一节必须逐字扒全每一句，一句都不要漏。总结里的人物与场景锚点要写清商品的可见特征（颜色、形状、材质外观、标志位置）以及人物怎么拿着、怎么展示它。复刻可行性重点判断商品细节能否与原物严格一致。',
  showcase: '本视频以纯展示为主，通常没有口播。把力气放在镜头语言上：每个镜头的景别、机位、运动方向和速度都要写准。总结里的画面风格要写清色彩基调、光线类型、剪辑节奏和转场方式。逐镜头生成提示词要写清主体的材质外观和它在空间里的位置。',
  narrative: '本视频以剧情叙事为主。逐镜头拉片的画面内容要写清人物的动作起止、表情变化和人物之间的空间关系。总结要写清情绪弧线和场景的固定元素。复刻可行性重点判断真人面部特写和复杂肢体动作。',
  tutorial: '本视频以教程演示为主。按操作顺序逐镜头写清每一步做了什么、手在画面里的哪个位置、操作对象是什么。画面里出现的文字、标注和界面元素要逐字转录。复刻可行性重点判断可读的小字和界面细节。',
}

/** Extensions appended to the base instruction; neither one branches it. */
export interface InstructionOptions {
  /** Reverse-engineering viewpoint; absent keeps the general instruction. */
  view?: VideoView | undefined
  /** Emit the pinned English half under `[CN]` and `[EN]` markers. */
  bilingual?: boolean | undefined
}

/**
 * Assemble the system instruction: the pinned preamble, the optional viewpoint
 * emphasis, the section structure in one or two languages, the trailing
 * machine-readable block request, and the optional free-text emphasis.
 * @param focus - aspect to emphasize; empty or absent adds no suffix.
 * @param options - viewpoint and language extensions; absent adds neither.
 * @returns the system instruction text.
 */
export function instruction(focus?: string, options?: InstructionOptions): string {
  const bilingual = options?.bilingual === true
  const view = options?.view === undefined ? '' : `\n\n${VIEW_SUFFIXES[options.view]}`
  const body = bilingual
    ? `请输出中英双语，严格使用以下结构，不添加任何额外章节：\n\n[CN]\n${CN_SECTIONS}\n\n[EN]\n${EN_SECTIONS}`
    : `严格使用以下结构，不添加任何额外章节：\n\n${CN_SECTIONS}`
  const closing = bilingual
    ? '只输出 [CN] 与 [EN] 两个区块和末尾的 video-spec 代码块，不要添加任何额外解释或章节。'
    : '只输出以上章节和末尾的 video-spec 代码块，不要添加任何额外解释或章节。'
  const emphasis = focus === undefined || focus.length === 0 ? '' : `\n特别侧重：${focus}`
  return `${PREAMBLE}${view}\n\n${body}\n\n${SPEC_INSTRUCTION}\n\n${closing}${emphasis}`
}
