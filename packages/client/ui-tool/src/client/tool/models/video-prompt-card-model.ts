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
  /** Sum of the numeric duration cells, or null when none parsed as a number. */
  totalSeconds: number | null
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
  return {
    shots,
    storyboard: str(record, 'storyboard'),
    summary: str(record, 'summary'),
    reusablePrompt: str(record, 'reusablePrompt'),
    totalSeconds: totalSeconds(shots),
  }
}
