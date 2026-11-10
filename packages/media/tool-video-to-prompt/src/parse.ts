/**
 * Tolerant reader that lifts the structured shot breakdown, style summary,
 * reusable generation prompt, transcript, feasibility notes, and reported
 * aspect out of the model's free-form answer, then derives the segmented
 * generation plan from them.
 *
 * Every failure mode degrades instead of throwing: the complete answer is
 * already the model-visible result, so a vendor whose formatting drifts must
 * cost the UI its table, never the whole call.
 *
 * The grouping arithmetic lives here rather than in the instruction. The shot
 * table already carries every duration, so asking the model to also report
 * group boundaries would create a second source of truth that can only drift;
 * deriving them keeps the generator's duration contract in one testable place.
 * @module @deepseek-ai/dsh-tool-video-to-prompt
 */

import z from '@deepseek-ai/schemastery'

/**
 * One parsed row of the Chinese shot-breakdown table. A type alias rather than
 * an interface so TypeScript grants it the implicit index signature the tool
 * registry's `JsonValue` presentation meta requires.
 */
export type VideoShot = {
  /** Shot number cell, verbatim (`镜号`). */
  shot: string
  /** Framing and camera angle cell (`景别/角度`). */
  framing: string
  /** Camera movement cell (`运动`). */
  movement: string
  /** Visual content cell (`画面内容`). */
  visual: string
  /** Audio cell (`音频`). */
  audio: string
  /** Shot length cell in seconds (`时长(秒)`). */
  duration: string
}

/**
 * One contiguous run of shots that fits a single video generation, derived from
 * the shot table's durations. A type alias for the same `JsonValue` reason as
 * {@link VideoShot}.
 */
export type VideoGroup = {
  /** Shot label of the group's first row, verbatim from the `镜号` cell. */
  from: string
  /** Shot label of the group's last row, verbatim from the `镜号` cell. */
  to: string
  /** Generation duration in whole seconds, clamped to the generator's contract. */
  seconds: number
  /** Assembled prompt for one continuous generation, bounded by {@link MAX_GROUP_PROMPT_CHARS}. */
  prompt: string
}

/**
 * Structured projection of one completion, carried as `presentationMeta`.
 * A type alias for the same `JsonValue` reason as {@link VideoShot}.
 *
 * {@link storyboard} and {@link summary} are the two blocks the card renders
 * side by side, split where the migrated Mono workflow splits them
 * (`src/popup/workflow-video.js`, `splitVideoBlock`): everything before the
 * first summary heading is the shot breakdown, and the summary runs from that
 * heading through the reusable prompt. The appended transcript, feasibility,
 * and per-shot prompt sections each get their own field instead of joining the
 * summary block, so the summary stays the bounded pair of blocks the card's
 * copy button hands out.
 */
export type VideoPromptMeta = {
  /** Parsed shot rows, bounded by {@link MAX_SHOTS}; empty when no table was found. */
  shots: VideoShot[]
  /** The shot-breakdown block verbatim, bounded by {@link MAX_STORYBOARD_CHARS}; empty when absent. */
  storyboard: string
  /** The summary block from its heading through the reusable prompt, bounded by {@link MAX_SECTION_CHARS}; empty when absent. */
  summary: string
  /** The `## 可复用视频生成提示词` section body alone, bounded by {@link MAX_SECTION_CHARS}; empty when absent. */
  reusablePrompt: string
  /** The `## 口播文案` section body alone, bounded by {@link MAX_SECTION_CHARS}; empty when absent. */
  script: string
  /** The `## 复刻可行性` section body alone, bounded by {@link MAX_SECTION_CHARS}; empty when absent. */
  feasibility: string
  /** Aspect reported by the trailing spec block; empty when the block is absent or malformed. */
  aspect: string
  /** Segmented generation plan, bounded by {@link MAX_GROUPS}; empty when no group could be derived. */
  groups: VideoGroup[]
}

/**
 * Row cap on the parsed table. The meta rides the WebSocket mux and is
 * persisted into the session log, so the bound applies to the complete emitted
 * value rather than to any single chunk.
 */
export const MAX_SHOTS = 80

/** Character cap per table cell, applied after trimming. */
export const MAX_CELL_CHARS = 400

/** Character cap on each extracted prose section. */
export const MAX_SECTION_CHARS = 4000

/**
 * Character cap on the shot-breakdown block. It is the whole Markdown table
 * rather than one prose section — a long-form breakdown legitimately runs
 * several times {@link MAX_SECTION_CHARS} — and the copy button hands this
 * text out verbatim, so the bound has to clear a real table rather than a
 * paragraph.
 */
export const MAX_STORYBOARD_CHARS = 20000

/**
 * Character cap on one per-shot generation prompt line. Wider than
 * {@link MAX_CELL_CHARS} because the line has to carry a complete generatable
 * description of one shot rather than one table cell's worth of it.
 */
export const MAX_SHOT_PROMPT_CHARS = 600

/**
 * Cap on the derived groups. Fifteen seconds a group covers about five minutes
 * of source video, past which the segmented plan is less useful than the whole
 * video's reusable prompt; the overflow is dropped rather than truncated
 * mid-group.
 */
export const MAX_GROUPS = 20

/**
 * Character cap on one assembled group prompt. A group holds at most
 * {@link MAX_GROUP_SECONDS} seconds of shots, so this mirrors
 * {@link MAX_SECTION_CHARS}: the skeleton plus every line of a full group fits
 * with room to spare, and the bound catches a runaway line count instead.
 */
export const MAX_GROUP_PROMPT_CHARS = 4000

/**
 * Whole seconds a single generation may cover. This mirrors the duration
 * contract the configured video generator enforces
 * (`packages/media/tool-generate-video/src/generation.ts`); it is a copy of
 * that ceiling, not an independently tunable value.
 */
export const MAX_GROUP_SECONDS = 15

/** Column count of the shot-breakdown table defined by the instruction. */
const SHOT_COLUMNS = 6

/**
 * Headings that close the summary block. The summary stays the bounded pair of
 * sections the card's copy button hands out, so the appended per-shot sections
 * end it instead of joining it. An answer without them — including every
 * already-persisted bilingual completion — leaves the summary running to the
 * end of its region, exactly as before.
 */
const SUMMARY_ENDINGS: readonly string[] = ['口播文案', '复刻可行性', '逐镜头生成提示词']

/** Leading number of a duration cell, the same reading the card model uses. */
const DURATION_NUMBER = /\d+(?:\.\d+)?/

/** One `S<镜号>：<text>` line of a per-shot section. */
const SHOT_LINE = /^S\s*(\d+)\s*[:：]\s*(.+)$/

/** Shot number inside a table's `镜号` cell, which may carry decoration. */
const SHOT_DIGITS = /\d+/

/** A fenced code block: its info-string and body. `g` — callers reset `lastIndex`. */
const CODE_FENCE = /```([^\n`]*)\r?\n([\s\S]*?)```/g

/** The info-string the instruction asks the spec block to carry. */
const SPEC_INFO = 'video-spec'

/** The trailing machine-readable block's fields; unknown keys are stripped. */
const specSchema = z.object({ aspect: z.union(['portrait', 'landscape']).required() })

/** The trailing block after {@link specSchema} validation. */
type VideoSpec = { aspect: 'portrait' | 'landscape' }

/**
 * Skeleton lines around a group's per-shot prompts. The wording is pinned here
 * rather than asked of the model so that every group carries the same
 * no-text, no-transition, hard-cut contract the generator needs, and so a
 * drifted answer loses at most one line instead of the group.
 * @param count - shots in the group.
 * @param seconds - the group's clamped generation duration.
 * @returns the group prompt's opening line.
 */
function groupHeader(count: number, seconds: number): string {
  return `以下 ${String(count)} 个镜头为一段连续生成，镜头之间硬切，总时长 ${String(seconds)} 秒。`
}

/** Closing line appended to every group prompt. */
const GROUP_FOOTER = '真实手机拍摄质感。画面中无文字、无字幕、无水印；镜头之间硬切，无任何转场特效。'

/**
 * The `[CN]` half of a bilingual answer, or the whole text when the marker is
 * absent. `[EN]` ends the block; the Chinese sections are the ones the table
 * parser and the UI read.
 * @param text - the complete completion text.
 * @returns the Chinese region to scan.
 */
function chineseRegion(text: string): string {
  const start = text.indexOf('[CN]')
  const body = start === -1 ? text : text.slice(start + '[CN]'.length)
  const end = body.indexOf('[EN]')
  return end === -1 ? body : body.slice(0, end)
}

/**
 * Multiline pattern matching one `## <heading>` line and nothing else. Every
 * heading passed in is a compile-time literal from this module.
 * @param heading - exact heading text following the hashes.
 * @returns a fresh pattern for one `exec` scan.
 */
function headingPattern(heading: string): RegExp {
  return new RegExp(`^[ \t]*#{2,}[ \t]*${heading}[ \t]*$`, 'm')
}

/**
 * Body of the first `## <heading>` section in `region`, up to the next `##`.
 * @param region - text to scan.
 * @param heading - exact heading text following `##`.
 * @returns the trimmed section body, or empty when the heading is absent.
 */
function section(region: string, heading: string): string {
  const match = headingPattern(heading).exec(region)
  if (match === null) return ''
  const after = region.slice(match.index + match[0].length)
  const next = /^[ \t]*#{2,}[ \t]*\S/m.exec(after)
  return (next === null ? after : after.slice(0, next.index)).trim()
}

/**
 * Split one Markdown table line into trimmed cells, dropping the empty edges
 * produced by the leading and trailing pipes.
 * @param line - a line already known to start with `|`.
 * @returns the cell texts in column order.
 */
function cells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map(cell => cell.trim())
}

/** True for the `|---|:--:|` alignment line that follows a Markdown header. */
function isSeparatorRow(parts: readonly string[]): boolean {
  return parts.every(part => /^:?-{1,}:?$/.test(part))
}

/** True for the instruction's own header row, in either language. */
function isHeaderRow(parts: readonly string[]): boolean {
  const first = parts[0] as string
  return first === '镜号' || first.toLowerCase() === 'shot'
}

/** Trim a cell to {@link MAX_CELL_CHARS}, marking the elision. */
function boundCell(value: string): string {
  return value.length <= MAX_CELL_CHARS ? value : `${value.slice(0, MAX_CELL_CHARS - 1)}…`
}

/** Trim a prose section to {@link MAX_SECTION_CHARS}, marking the elision. */
function boundSection(value: string): string {
  return bound(value, MAX_SECTION_CHARS)
}

/** Trim `value` to `limit` characters, marking the elision. */
function bound(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`
}

/**
 * Headings that open the summary half of the answer, in the order Mono's
 * `splitVideoBlock` tries them: the block is cut at the first one present, so
 * a completion that omitted `## 总结` still separates its reusable prompt from
 * the breakdown instead of collapsing both into one module.
 */
const SUMMARY_HEADINGS: readonly string[] = [
  '总结',
  'Summary',
  '可复用视频生成提示词',
  'Reusable Video Generation Prompt',
]

/**
 * Split one language region into the shot-breakdown block and the summary
 * block at the first summary heading, each kept verbatim with its heading.
 * A region with no summary heading is all breakdown, which is what makes a
 * truncated answer degrade into one filled module rather than two empty ones.
 * The summary ends at the first appended per-shot section so it stays the
 * bounded pair of blocks the card copies; a region without those sections
 * leaves it running to the end, as before.
 * @param region - the language region to split.
 * @returns both halves, trimmed; either may be empty.
 */
function splitRegion(region: string): { storyboard: string; summary: string } {
  let cut = -1
  for (const heading of SUMMARY_HEADINGS) {
    const match = new RegExp(`^[ 	]*#{2,}[ 	]*${heading}[ 	]*$`, 'm').exec(region)
    if (match !== null && (cut === -1 || match.index < cut)) cut = match.index
  }
  if (cut === -1) return { storyboard: region.trim(), summary: '' }
  const summary = region.slice(cut)
  let end = summary.length
  for (const heading of SUMMARY_ENDINGS) {
    const match = headingPattern(heading).exec(summary)
    if (match !== null && match.index < end) end = match.index
  }
  return { storyboard: region.slice(0, cut).trim(), summary: summary.slice(0, end).trim() }
}

/**
 * Read every data row of the shot-breakdown table out of a section body.
 * Header, alignment, and short rows are skipped; the result is capped at
 * {@link MAX_SHOTS}.
 * @param body - the `## 逐镜头拉片` section text.
 * @returns the parsed rows, possibly empty.
 */
function parseShots(body: string): VideoShot[] {
  const shots: VideoShot[] = []
  for (const line of body.split('\n')) {
    if (!line.trim().startsWith('|')) continue
    const parts = cells(line)
    if (parts.length < SHOT_COLUMNS) continue
    if (isSeparatorRow(parts) || isHeaderRow(parts)) continue
    shots.push({
      shot: boundCell(parts[0] as string),
      framing: boundCell(parts[1] as string),
      movement: boundCell(parts[2] as string),
      visual: boundCell(parts[3] as string),
      audio: boundCell(parts[4] as string),
      duration: boundCell(parts[5] as string),
    })
    if (shots.length === MAX_SHOTS) break
  }
  return shots
}

/**
 * Aspect reported by one spec block's JSON body.
 * @param json - the fenced body text.
 * @returns `portrait` or `landscape`, or empty when the body is not that object.
 */
function parseAspect(json: string): string {
  try {
    // Schemastery validates the shape at runtime; the cast only widens the
    // JSON-decoded value to the schema's expected input type.
    const spec: VideoSpec = specSchema(JSON.parse(json) as Parameters<typeof specSchema>[0])
    return spec.aspect
  } catch {
    // Unparsable JSON, or an aspect outside the enum, costs the aspect prefill
    // alone: every free-text section is lifted independently and the
    // model-visible result is the vendor's own text.
    return ''
  }
}

/** One located spec block: where its fence starts, how far it spans, and its aspect. */
type SpecBlock = { at: number; span: number; aspect: string }

/**
 * Lift the trailing machine-readable block out of one completion.
 *
 * The fence is removed from the returned body before any section is read, so
 * its JSON never reaches the summary block or a copy button. The `video-spec`
 * info-string wins; a vendor that answers with a plain `json` fence still
 * reports its aspect, because an unnamed fence is accepted on content alone.
 * Only a block that validates is stripped, so an unrelated code block in the
 * answer survives, and the last candidate of each kind wins because the
 * instruction puts this block at the very end.
 * @param text - the complete completion text.
 * @returns the text without the spec fence, and the reported aspect or empty.
 */
function extractSpec(text: string): { body: string; aspect: string } {
  CODE_FENCE.lastIndex = 0
  let named: SpecBlock | null = null
  let unnamed: SpecBlock | null = null
  for (let match = CODE_FENCE.exec(text); match !== null; match = CODE_FENCE.exec(text)) {
    const block: SpecBlock = { at: match.index, span: match[0].length, aspect: parseAspect(match[2] as string) }
    if ((match[1] as string).trim() === SPEC_INFO) named = block
    else if (block.aspect !== '') unnamed = block
  }
  const spec = named ?? unnamed
  if (spec === null) return { body: text, aspect: '' }
  const body = `${text.slice(0, spec.at)}${text.slice(spec.at + spec.span)}`.trimEnd()
  return { body, aspect: spec.aspect }
}

/**
 * Per-shot prompt lines of one `S<镜号>：<text>` section, keyed by shot number.
 * @param body - the section text.
 * @returns bounded lines by shot number; a line without both is dropped.
 */
function shotPromptLines(body: string): Map<number, string> {
  const lines = new Map<number, string>()
  for (const raw of body.split('\n')) {
    const match = SHOT_LINE.exec(raw.trim().replace(/^[-*]\s*/, ''))
    if (match === null) continue
    lines.set(Number(match[1]), bound(match[2] as string, MAX_SHOT_PROMPT_CHARS))
  }
  return lines
}

/**
 * One shot row paired with its generation prompt line. Pairing before grouping
 * keeps the two from being indexed as parallel arrays, where an off-by-one
 * would silently describe one shot with another's prompt.
 */
type ShotPlan = { shot: VideoShot; prompt: string }

/**
 * Pair the parsed shot rows with their prompt lines by shot number. A row whose
 * label carries no digits, or whose line is missing, pairs with an empty prompt
 * and the group falls back to that row's own visual cell — the same model's
 * description of the same shot, so the currency stays consistent.
 * @param shots - parsed table rows.
 * @param lines - prompt lines keyed by shot number.
 * @returns one pair per row, in table order.
 */
function planShots(shots: readonly VideoShot[], lines: Map<number, string>): ShotPlan[] {
  return shots.map((shot) => {
    const digits = SHOT_DIGITS.exec(shot.shot)
    return { shot, prompt: digits === null ? '' : lines.get(Number(digits[0])) ?? '' }
  })
}

/**
 * Assemble one group's generation prompt out of its rows' lines.
 * @param plans - paired shot rows and prompt lines.
 * @param start - index of the group's first pair.
 * @param end - index of the group's last pair, inclusive.
 * @param sum - the group's unrounded duration in seconds.
 * @returns the bounded group.
 */
function buildGroup(plans: readonly ShotPlan[], start: number, end: number, sum: number): VideoGroup {
  const lines: string[] = []
  for (let index = start; index <= end; index++) {
    const plan = plans[index] as ShotPlan
    lines.push(plan.prompt.length > 0 ? plan.prompt : plan.shot.visual)
  }
  const seconds = Math.min(MAX_GROUP_SECONDS, Math.max(1, Math.ceil(sum)))
  return {
    from: (plans[start] as ShotPlan).shot.shot,
    to: (plans[end] as ShotPlan).shot.shot,
    seconds,
    prompt: bound(`${groupHeader(lines.length, seconds)}\n${lines.join('\n')}\n${GROUP_FOOTER}`, MAX_GROUP_PROMPT_CHARS),
  }
}

/**
 * Derive the segmented generation plan from the shot table's own durations.
 *
 * Adjacent rows are packed into one group while their durations stay within
 * {@link MAX_GROUP_SECONDS}; a row longer than that ceiling becomes a group of
 * its own and is clamped. Every row must carry a positive duration: a partial
 * plan would silently omit shots, which is worse than no plan at all, so one
 * unparseable cell yields an empty result and the card falls back to the whole
 * video's reusable prompt.
 * @param plans - paired shot rows and prompt lines.
 * @returns at most {@link MAX_GROUPS} groups, in table order.
 */
function planGroups(plans: readonly ShotPlan[]): VideoGroup[] {
  const durations: number[] = []
  for (const plan of plans) {
    const match = DURATION_NUMBER.exec(plan.shot.duration)
    if (match === null) return []
    const value = Number(match[0])
    if (!Number.isFinite(value) || value <= 0) return []
    durations.push(value)
  }
  const groups: VideoGroup[] = []
  let start = 0
  let sum = 0
  for (let index = 0; index < durations.length; index++) {
    const duration = durations[index] as number
    if (sum > 0 && sum + duration > MAX_GROUP_SECONDS) {
      groups.push(buildGroup(plans, start, index - 1, sum))
      start = index
      sum = 0
    }
    sum += duration
  }
  if (sum > 0) groups.push(buildGroup(plans, start, durations.length - 1, sum))
  return groups.slice(0, MAX_GROUPS)
}

/**
 * Project one completion into the structured meta the tool card renders.
 * A missing marker, heading, table, or spec block yields empty fields rather
 * than an error: `output.render` already carries the full text the model
 * produced.
 * @param text - the complete completion text.
 * @returns bounded shots, the bounded card blocks, and the derived plan.
 */
export function parseVideoPrompt(text: string): VideoPromptMeta {
  const spec = extractSpec(text)
  const region = chineseRegion(spec.body)
  const halves = splitRegion(region)
  const shots = parseShots(section(region, '逐镜头拉片'))
  const plans = planShots(shots, shotPromptLines(section(region, '逐镜头生成提示词')))
  return {
    shots,
    storyboard: bound(halves.storyboard, MAX_STORYBOARD_CHARS),
    summary: boundSection(halves.summary),
    reusablePrompt: boundSection(section(region, '可复用视频生成提示词')),
    script: boundSection(section(region, '口播文案')),
    feasibility: boundSection(section(region, '复刻可行性')),
    aspect: spec.aspect,
    groups: planGroups(plans),
  }
}
