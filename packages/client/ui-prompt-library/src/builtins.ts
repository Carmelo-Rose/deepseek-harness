/**
 * Built-in chat prompts. Titles, descriptions, and prompt text are Chinese
 * product copy. Square brackets mark the first span the composer selects.
 * @module @deepseek-ai/dsh-client-ui-prompt-library/src/builtins
 */

/** Category id. Display names live in the prompt-library locale. */
export const PROMPT_CATEGORIES = ['writing', 'commerce', 'analysis', 'general'] as const

/** One built-in category. */
export type PromptCategory = typeof PROMPT_CATEGORIES[number]

/** One built-in prompt the slash menu and welcome cards can name. */
export interface BuiltinPrompt {
  /** Stable id. */
  readonly id: string
  /** Slash token without the leading `/`. One word, unique in the catalog. */
  readonly slash: string
  /** Card and menu title. */
  readonly title: string
  /** Category id. */
  readonly category: PromptCategory
  /** One-line summary shown beside the title. */
  readonly description: string
  /** Text written into the composer. The first `[...]` span is selected. */
  readonly prompt: string
}

/** Built-in prompts in menu order: writing, commerce, analysis, then general. */
export const BUILTIN_PROMPTS: readonly BuiltinPrompt[] = [
  {
    id: 'weekly-report',
    slash: '写周报',
    title: '写周报',
    category: 'writing',
    description: '把本周要点收成一份周报',
    prompt: '请根据这些要点写一份周报，语气专业、简洁，用条目列出完成、进行中、下周计划和需要的支持。\n本周完成：[本周完成]\n进行中：[进行中]\n下周计划：[下周计划]\n需要的支持：[需要的支持]',
  },
  {
    id: 'rewrite',
    slash: '改写',
    title: '改写润色',
    category: 'writing',
    description: '按读者改写，保留原意',
    prompt: '请把下面这段文字改写得更清晰，适合[受众]阅读。保留原意和关键事实，不要添加原文没有的信息。\n[原文]',
  },
  {
    id: 'meeting-notes',
    slash: '纪要',
    title: '会议纪要',
    category: 'writing',
    description: '整理结论、待办和未决问题',
    prompt: '根据这段会议记录整理纪要。分三部分：已定结论、待办（写负责人和时间）、未决问题。不要补充记录里没有的决定。\n[会议记录]',
  },
  {
    id: 'product-copy',
    slash: '产品文案',
    title: '产品文案',
    category: 'writing',
    description: '写痛点、卖点和场景',
    prompt: '为一款[产品]写三段说明：买家痛点、核心卖点、使用场景。读者是[人群]。每段不超过 80 字，不夸大功效。',
  },
  {
    id: 'social-note',
    slash: '笔记',
    title: '社媒笔记',
    category: 'writing',
    description: '写一条可发布的笔记',
    prompt: '用笔记口吻介绍[主题]。给出一个标题、一段正文和 5 个话题标签。语气具体，不写无法兑现的承诺。',
  },
  {
    id: 'email-reply',
    slash: '回邮件',
    title: '回复邮件',
    category: 'writing',
    description: '按目的写一封简短回复',
    prompt: '请用礼貌、简短的中文回复这封邮件。回复要达成的目的是：[目的]。\n[邮件原文]',
  },
  {
    id: 'selling-points',
    slash: '卖点',
    title: '详情页卖点',
    category: 'commerce',
    description: '从产品信息里抽出卖点',
    prompt: '根据这些产品信息列出 6 条详情页卖点。每条一句话，先说买家能感知的差异，再说依据。不要编造信息里没有的参数。\n[产品信息]',
  },
  {
    id: 'hero-lines',
    slash: '主图文案',
    title: '主图短文案',
    category: 'commerce',
    description: '写能压在主图上的短句',
    prompt: '为[产品]写 5 条主图短文案。每条不超过 12 个字，适合叠在商品主图上，彼此不要重复同一个利益点。',
  },
  {
    id: 'competitor',
    slash: '竞品对比',
    title: '竞品对比',
    category: 'commerce',
    description: '按价格、材质、场景和人群对比',
    prompt: '对比[我方产品]和[竞品]。从价格、材质、使用场景、适合人群四个角度写对比，只写能核对的差异，不要贬低对方。',
  },
  {
    id: 'campaign',
    slash: '活动标题',
    title: '活动标题',
    category: 'commerce',
    description: '写一组活动标题',
    prompt: '为[活动]写 8 个标题。覆盖限时、利益点、人群和场景，每个不超过 18 个字。',
  },
  {
    id: 'support-reply',
    slash: '客服回复',
    title: '客服回复',
    category: 'commerce',
    description: '先安抚，再说明处理方式',
    prompt: '顾客说：[顾客原话]。请写一段客服回复：先回应该顾客在意的具体问题，再说明[处理方式]，最后写出顾客的下一步。',
  },
  {
    id: 'review-reply',
    slash: '回评价',
    title: '回复评价',
    category: 'commerce',
    description: '回复一条买家评价',
    prompt: '请回复这条买家评价。先感谢评价里的具体内容，再带出[品牌名]的处理态度。不要套用空泛的客套话。\n[评价原文]',
  },
  {
    id: 'interpret',
    slash: '解读数据',
    title: '数据解读',
    category: 'analysis',
    description: '说明变化并给出建议',
    prompt: '下面是一份数据。请用白话说明主要变化和可能原因，并给出 3 个可执行建议。不要编造表里没有的数字。\n[数据]',
  },
  {
    id: 'metric',
    slash: '定义指标',
    title: '指标定义',
    category: 'analysis',
    description: '写口径、公式和易混指标',
    prompt: '帮我定义指标「[指标名]」。写出统计口径、计算公式、统计周期，以及容易和它混淆的指标。缺的信息用问题标出，不要自行假设。',
  },
  {
    id: 'anomaly',
    slash: '查异常',
    title: '异常排查',
    category: 'analysis',
    description: '列出排查步骤和要核对的数据',
    prompt: '指标[指标名]在[时间]出现异常：[现象]。请列出排查步骤，以及每一步需要核对的数据。先查会改变结论的原因。',
  },
  {
    id: 'report-brief',
    slash: '报表摘要',
    title: '报表摘要',
    category: 'analysis',
    description: '先写结论，再写依据',
    prompt: '把这份报表写成给[读者]看的一段摘要。先写结论，再写支撑结论的数字。不要加入报表没有的判断。\n[报表内容]',
  },
  {
    id: 'sql-draft',
    slash: '写SQL',
    title: 'SQL 草稿',
    category: 'analysis',
    description: '按表结构写一条查询',
    prompt: '用[数据库]写一条 SQL，查出[要查的问题]。只使用下面给出的表和字段；不确定的连接条件用注释标出。\n[表结构]',
  },
  {
    id: 'experiment',
    slash: '实验结论',
    title: '实验结论',
    category: 'analysis',
    description: '判断实验能否上线',
    prompt: '根据这次实验结果，判断[实验]现在是否可以上线。说明样本、主要指标、风险，以及还缺什么证据。不要把不显著写成提升。\n[实验结果]',
  },
  {
    id: 'breakdown',
    slash: '拆任务',
    title: '拆解任务',
    category: 'general',
    description: '拆成有先后的步骤',
    prompt: '把这个目标拆成可执行的步骤。标出先后依赖，以及可以并行的部分。每步写成可以交付的结果，而不是抽象动作。\n[目标]',
  },
  {
    id: 'questions',
    slash: '先提问',
    title: '提问清单',
    category: 'general',
    description: '先问最影响结果的问题',
    prompt: '在开始做[事情]之前，列出还需要向我确认的问题。先问会改变做法的问题，已经能从现有信息确定的不要问。',
  },
  {
    id: 'summarize',
    slash: '总结',
    title: '总结长文',
    category: 'general',
    description: '压成五条要点',
    prompt: '用 5 条要点总结下面的内容。每条一句话，保留关键数字和专有名词，不加入原文没有的结论。\n[长文]',
  },
  {
    id: 'translate',
    slash: '翻译',
    title: '翻译润色',
    category: 'general',
    description: '按场合翻译并调整语气',
    prompt: '把下面的文字翻译成[目标语言]，并按[场合]调整语气。专有名词保留原文。\n[原文]',
  },
  {
    id: 'decide',
    slash: '做选择',
    title: '方案对比',
    category: 'general',
    description: '按成本、时间、风险和可逆性比较',
    prompt: '在[方案A]和[方案B]之间做选择。按成本、时间、风险和可逆性对比，最后给一个建议，并说明这个建议依赖的前提。',
  },
  {
    id: 'checklist',
    slash: '检查清单',
    title: '检查清单',
    category: 'general',
    description: '按必须、建议、可省略分组',
    prompt: '为[事项]列一份执行前检查清单。分成必须、建议、可以省略三组。必须项只保留不做就会出错的检查。',
  },
]

const PLACEHOLDER = /\[[^\[\]\n]+\]/u

/**
 * Locate the first bracket placeholder.
 * @param text - prompt text.
 * @returns the half-open range of the first `[...]`, or undefined when there is none.
 */
export function firstPlaceholder(text: string): { readonly start: number; readonly end: number } | undefined {
  const match = PLACEHOLDER.exec(text)
  if (match === null) return undefined
  return { start: match.index, end: match.index + match[0].length }
}

/**
 * Find one built-in prompt by id.
 * @param id - catalog id.
 * @returns the prompt, or undefined.
 */
export function promptById(id: string): BuiltinPrompt | undefined {
  return BUILTIN_PROMPTS.find(item => item.id === id)
}

/**
 * Find one built-in prompt by its slash token.
 * @param slash - token without the leading `/`.
 * @returns the prompt, or undefined.
 */
export function promptBySlash(slash: string): BuiltinPrompt | undefined {
  return BUILTIN_PROMPTS.find(item => item.slash === slash)
}

/**
 * Mix a session key into a stable non-negative integer.
 * @param text - session key and category.
 * @returns an unsigned 32-bit mix.
 */
function mix(text: string): number {
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/**
 * Pick one welcome card from each category. The same session key keeps the same four cards.
 * @param sessionKey - current session id.
 * @returns four prompts, in category order.
 */
export function heroSuggestions(sessionKey: string): readonly BuiltinPrompt[] {
  return PROMPT_CATEGORIES.map((category) => {
    const group = BUILTIN_PROMPTS.filter(item => item.category === category)
    const index = mix(`${sessionKey}:${category}`) % group.length
    const picked = group[index]
    /* v8 ignore next -- catalog tests keep every category non-empty, so the index stays in range */
    if (picked === undefined) throw new Error(`prompt library: empty category ${category}`)
    return picked
  })
}
