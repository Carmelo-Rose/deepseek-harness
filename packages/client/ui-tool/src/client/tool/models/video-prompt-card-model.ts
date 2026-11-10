/**
 * Card model for a settled `video_to_prompt` call: the shot-breakdown table
 * and block, the summary block, and the reusable generation prompt the tool
 * already parsed out of the vendor answer and shipped as `tool/result.meta`.
 *
 * The host owns the parsing and its bounds; this model only narrows the
 * `unknown` meta and derives the collapsed-row figures. A call whose meta is
 * missing or shaped differently yields null, and the row falls back to the
 * generic output text — a vendor whose formatting drifts costs the table, not
 * the row.
 */
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-chat/client'

/** One row of the shot-breakdown table, cells verbatim from the host. */
export interface VideoShotRow {
  /** Shot number cell (`镜号`). */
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
 * One generation-sized segment the host derived from the shot table's
 * durations, verbatim from `tool/result.meta`.
 */
export interface VideoGroupRow {
  /** Shot label of the segment's first row. */
  from: string
  /** Shot label of the segment's last row. */
  to: string
  /** Generation duration in whole seconds. */
  seconds: number
  /** Assembled prompt for one continuous generation. */
  prompt: string
}

/**
 * Labeled fields the summary module paints. Copying still uses the verbatim
 * {@link VideoPromptCardModel.summary} block — these fields are display-only.
 * `visualStyle`, `audioStyle`, and `anchors` are extracted from that block;
 * `reusablePrompt` and `feasibility` arrive as their own meta fields, because
 * the host closes the summary block before the sections that carry them.
 */
export interface VideoSummaryDisplay {
  /** Body after `画面风格` / `Visual Style`; empty when absent. */
  visualStyle: string
  /** Body after `音频风格` / `Audio Style`; empty when absent. */
  audioStyle: string
  /** Body after the character/scene-anchor label; empty when absent. */
  anchors: string
  /** Reusable generation prompt shown under its own label; empty when absent. */
  reusablePrompt: string
  /** Recreation-feasibility verdict and per-shot risks; empty when absent. */
  feasibility: string
  /** True when at least one labeled field is non-empty. */
  hasLabeledFields: boolean
}

/** Everything the video-prompt row derives from one settled call. */
export interface VideoPromptCardModel {
  /** Parsed shot rows in table order; empty when the vendor emitted no table. */
  shots: readonly VideoShotRow[]
  /** The shot-breakdown block verbatim, for the breakdown module's copy action; empty when absent. */
  storyboard: string
  /** The summary block verbatim (reusable prompt included), for the summary module; empty when absent. */
  summary: string
  /** The reusable video-generation prompt alone, handed to the video handoff slot; empty when absent. */
  reusablePrompt: string
  /** The per-shot speech transcript alone, for the transcript module's copy action; empty when absent. */
  script: string
  /** Display projection of the summary: labeled fields when parseable, else empty. */
  summaryDisplay: VideoSummaryDisplay
  /** Orientation the answer reported, or null when it reported none. */
  aspectRatio: 'landscape' | 'portrait' | null
  /** Generation-sized segments in table order; empty when none was derived. */
  groups: readonly VideoGroupRow[]
  /** Sum of the numeric duration cells, or null when none parsed as a number. */
  totalSeconds: number | null
}

/** Label markers that open each summary field, Chinese then English. */
const VISUAL_MARKERS = ['画面风格', 'Visual Style'] as const
const AUDIO_MARKERS = ['音频风格', 'Audio Style'] as const
const ANCHOR_MARKERS = [
  '人物与场景锚点',
  '人物与场景',
  'Character & Scene Anchors',
  'Character and Scene Anchors',
] as const
const PROMPT_MARKERS = [
  '可复用视频生成提示词',
  'Reusable Video Generation Prompt',
] as const

/** Escape a literal for use inside a RegExp character class / pattern. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Body of a `**label：**` / `label:` field in the summary block, up to the next
 * known field label, Markdown heading, or end of text.
 * @param text - the summary block (or a language region).
 * @param markers - accepted spellings for this field's label.
 * @returns the trimmed body, or empty when no label matches.
 */
function extractLabeledField(text: string, markers: readonly string[]): string {
  for (const marker of markers) {
    const pattern = new RegExp(
      `(?:^|\\n)\\s*(?:\\*\\*)?${escapeRegExp(marker)}(?:\\*\\*)?\\s*[：:]\\s*(?:\\*\\*)?\\s*`,
      'i',
    )
    const match = pattern.exec(text)
    if (match === null) continue
    const after = text.slice(match.index + match[0].length)
    const next = new RegExp(
      '(?:^|\\n)\\s*(?:\\*\\*)?'
      + '(?:画面风格|音频风格|人物与场景锚点|人物与场景|Visual Style|Audio Style'
      + '|Character\\s*&\\s*Scene Anchors|Character and Scene Anchors'
      + '|可复用视频生成提示词|Reusable Video Generation Prompt)'
      + '(?:\\*\\*)?\\s*[：:]|(?:^|\\n)\\s*#{1,3}\\s+',
      'im',
    ).exec(after)
    return (next === null ? after : after.slice(0, next.index)).trim()
  }
  return ''
}

/**
 * Body of a `## <heading>` section when the reusable prompt was not already
 * lifted into meta (formatting drift that still kept the heading).
 * @param text - the summary block.
 * @param markers - accepted section titles.
 * @returns the trimmed section body, or empty when absent.
 */
function extractPromptSection(text: string, markers: readonly string[]): string {
  for (const marker of markers) {
    const pattern = new RegExp(
      `^[ \\t]*#{1,3}[ \\t]*${escapeRegExp(marker)}[ \\t]*$`,
      'im',
    )
    const match = pattern.exec(text)
    if (match === null) continue
    const after = text.slice(match.index + match[0].length)
    const next = /^[ \t]*#{1,3}[ \t]*\S/m.exec(after)
    return (next === null ? after : after.slice(0, next.index)).trim()
  }
  return ''
}

/**
 * Project the summary block into labeled display fields. Prefer the already
 * parsed `reusablePrompt`; fall back to the heading section inside `summary`.
 * @param summary - verbatim summary block used for copy.
 * @param reusablePrompt - prompt already extracted by the host parser.
 * @param feasibility - feasibility verdict already extracted by the host parser.
 * @returns display fields; `hasLabeledFields` is false when nothing labeled.
 */
export function summaryDisplay(summary: string, reusablePrompt: string, feasibility: string): VideoSummaryDisplay {
  const visualStyle = extractLabeledField(summary, VISUAL_MARKERS)
  const audioStyle = extractLabeledField(summary, AUDIO_MARKERS)
  const anchors = extractLabeledField(summary, ANCHOR_MARKERS)
  const prompt = reusablePrompt.trim().length > 0
    ? reusablePrompt.trim()
    : extractPromptSection(summary, PROMPT_MARKERS)
  return {
    visualStyle,
    audioStyle,
    anchors,
    reusablePrompt: prompt,
    feasibility: feasibility.trim(),
    hasLabeledFields:
      visualStyle.length > 0
      || audioStyle.length > 0
      || anchors.length > 0
      || prompt.length > 0
      || feasibility.trim().length > 0,
  }
}

/** Read a string field off an untyped record, defaulting to empty. */
function str(source: Record<string, unknown>, key: string): string {
  const value = source[key]
  return typeof value === 'string' ? value : ''
}

/** Narrow one meta entry into a shot row; non-objects are dropped. */
function shotRow(entry: unknown): VideoShotRow | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null
  const record = entry as Record<string, unknown>
  return {
    shot: str(record, 'shot'),
    framing: str(record, 'framing'),
    movement: str(record, 'movement'),
    visual: str(record, 'visual'),
    audio: str(record, 'audio'),
    duration: str(record, 'duration'),
  }
}

/**
 * Total runtime across the parsed shots. A cell like `2.5` or `约 3 秒` yields
 * its leading number; a cell with no number contributes nothing, and a table
 * where nothing parsed yields null so the row shows no duration at all rather
 * than a misleading zero.
 * @param shots - the parsed shot rows.
 * @returns the summed seconds, or null when no cell carried a number.
 */
function totalSeconds(shots: readonly VideoShotRow[]): number | null {
  let total = 0
  let seen = false
  for (const shot of shots) {
    const match = /-?\d+(?:\.\d+)?/.exec(shot.duration)
    if (match === null) continue
    const value = Number(match[0])
    if (!Number.isFinite(value)) continue
    total += value
    seen = true
  }
  return seen ? Math.round(total * 10) / 10 : null
}

/**
 * Longest segment the configured video generator accepts in one call. The
 * value feeds a control that submits a paid generation, so a meta written by a
 * host with a different ceiling is dropped rather than handed to the composer.
 */
const MAX_GROUP_SECONDS = 15

/** Narrow one meta entry into a group row; non-objects and bad durations drop. */
function groupRow(entry: unknown): VideoGroupRow | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null
  const record = entry as Record<string, unknown>
  const seconds = record.seconds
  if (typeof seconds !== 'number' || !Number.isInteger(seconds)
    || seconds < 1 || seconds > MAX_GROUP_SECONDS) return null
  const prompt = str(record, 'prompt')
  if (prompt.length === 0) return null
  return { from: str(record, 'from'), to: str(record, 'to'), seconds, prompt }
}

/**
 * Derive the video-prompt card from a frozen call slice.
 * @param block - RunningToolCall or ToolResultNode off the snapshot caches.
 * @returns the card model, or null while running, on failure, or without meta.
 */
export function videoPromptCardModel(block: ToolCallBlock): VideoPromptCardModel | null {
  if (!('kind' in block)) return null
  if (block.isError) return null
  const meta = block.meta
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return null
  const record = meta as Record<string, unknown>
  const raw = record.shots
  if (!Array.isArray(raw)) return null
  const shots = raw.map(shotRow).filter((row): row is VideoShotRow => row !== null)
  const summary = str(record, 'summary')
  const reusablePrompt = str(record, 'reusablePrompt')
  const feasibility = str(record, 'feasibility')
  const aspect = str(record, 'aspect')
  const rawGroups = record.groups
  return {
    shots,
    storyboard: str(record, 'storyboard'),
    summary,
    reusablePrompt,
    script: str(record, 'script'),
    summaryDisplay: summaryDisplay(summary, reusablePrompt, feasibility),
    aspectRatio: aspect === 'landscape' || aspect === 'portrait' ? aspect : null,
    groups: Array.isArray(rawGroups)
      ? rawGroups.map(groupRow).filter((row): row is VideoGroupRow => row !== null)
      : [],
    totalSeconds: totalSeconds(shots),
  }
}
