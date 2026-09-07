/**
 * Tolerant reader that lifts the structured shot breakdown, style summary, and
 * reusable generation prompt out of the model's free-form bilingual answer.
 *
 * Every failure mode degrades instead of throwing: the complete answer is
 * already the model-visible result, so a vendor whose formatting drifts must
 * cost the UI its table, never the whole call.
 * @module @deepseek-ai/dsh-tool-video-to-prompt
 */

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
 * Structured projection of one completion, carried as `presentationMeta`.
 * A type alias for the same `JsonValue` reason as {@link VideoShot}.
 *
 * {@link storyboard} and {@link summary} are the two blocks the card renders
 * side by side, split exactly where the migrated Mono workflow splits them
 * (`src/popup/workflow-video.js`, `splitVideoBlock`): everything before the
 * first summary heading is the shot breakdown, everything from it onward is
 * the summary, reusable prompt included. Each is a whole Markdown block so
 * copying one pastes as it reads.
 */
export type VideoPromptMeta = {
  /** Parsed shot rows, bounded by {@link MAX_SHOTS}; empty when no table was found. */
  shots: VideoShot[]
  /** The shot-breakdown block verbatim, bounded by {@link MAX_STORYBOARD_CHARS}; empty when absent. */
  storyboard: string
  /** The summary block from its heading to the end of the Chinese region, bounded by {@link MAX_SECTION_CHARS}; empty when absent. */
  summary: string
  /** The `## 可复用视频生成提示词` section body alone, bounded by {@link MAX_SECTION_CHARS}; empty when absent. */
  reusablePrompt: string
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

/** Column count of the shot-breakdown table defined by the instruction. */
const SHOT_COLUMNS = 6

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
 * Body of the first `## <heading>` section in `region`, up to the next `##`.
 * @param region - text to scan.
 * @param heading - exact heading text following `##`.
 * @returns the trimmed section body, or empty when the heading is absent.
 */
function section(region: string, heading: string): string {
  const pattern = new RegExp(`^[ \t]*#{2,}[ \t]*${heading}[ \t]*$`, 'm')
  const match = pattern.exec(region)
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
  return { storyboard: region.slice(0, cut).trim(), summary: region.slice(cut).trim() }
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
 * Project one completion into the structured meta the tool card renders.
 * A missing marker, heading, or table yields empty fields rather than an
 * error: `output.render` already carries the full text the model produced.
 * @param text - the complete completion text.
 * @returns bounded shots plus the two bounded card blocks and the reusable prompt.
 */
export function parseVideoPrompt(text: string): VideoPromptMeta {
  const region = chineseRegion(text)
  const halves = splitRegion(region)
  return {
    shots: parseShots(section(region, '逐镜头拉片')),
    storyboard: bound(halves.storyboard, MAX_STORYBOARD_CHARS),
    summary: boundSection(halves.summary),
    reusablePrompt: boundSection(section(region, '可复用视频生成提示词')),
  }
}
