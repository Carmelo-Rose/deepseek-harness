/** Bundled release notes. A bad file fails at load. */
import raw from '../notes/release-notes.json' with { type: 'json' }
import type { ReleaseNote, ReleaseNoteItem } from '../types.ts'

const GROUPS = ['features', 'improvements', 'fixes'] as const
const ROOT_KEYS = new Set(['versions'])
const VERSION_KEYS = new Set(['id', 'confirmed', 'headline', ...GROUPS])
const ITEM_KEYS = new Set(['zh', 'en'])
const DATE_ID = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Report a notes-file failure.
 * @param message - what is wrong with the file.
 * @returns never.
 */
function fail(message: string): never {
  throw /* plain-error: fail throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`release notes: ${message}`)
}

/**
 * Whether a JSON value is a non-array object.
 * @param value - parsed JSON value.
 * @returns the object record when the value is one.
 */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Whether an id is the calendar date written in the notes file.
 * @param id - candidate version id.
 * @returns true when the id is a real UTC calendar date.
 */
export function isReleaseDate(id: string): boolean {
  // `scripts/archived-agent-notes.ts` validates the same calendar form. A shipped browser
  // package cannot import from `scripts/`, so each owner keeps its own copy.
  /* jscpd:ignore-start */
  const match = DATE_ID.exec(id)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  // An impossible day rolls into the next month, so the month check rejects it.
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
  /* jscpd:ignore-end */
}

/**
 * Reject keys the notes file does not define.
 * @param value - object being checked.
 * @param allowed - keys this object may contain.
 * @param where - location used in the failure.
 */
function rejectUnknownKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>, where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${where} unexpected key ${key}`)
  }
}

/**
 * Read one change sentence.
 * @param value - JSON value for the sentence.
 * @param where - location used in the failure.
 * @returns the sentence, omitting an empty English field.
 */
function parseItem(value: unknown, where: string): ReleaseNoteItem {
  if (!isPlainRecord(value)) fail(`${where} must be an object`)
  rejectUnknownKeys(value, ITEM_KEYS, where)
  const zh = value.zh
  if (typeof zh !== 'string' || zh.trim() === '') fail(`${where}.zh must be non-empty text`)
  if (!('en' in value)) return { zh }
  const en = value.en
  if (typeof en !== 'string') fail(`${where}.en must be text`)
  if (en.trim() === '') return { zh }
  return { zh, en }
}

/**
 * Read one change group.
 * @param value - JSON value for the group.
 * @param where - location used in the failure.
 * @returns the sentences in file order.
 */
function parseGroup(value: unknown, where: string): ReleaseNoteItem[] {
  if (!Array.isArray(value)) fail(`${where} must be an array`)
  return value.map((item, index) => parseItem(item, `${where}[${index}]`))
}

/**
 * Read one version entry.
 * @param value - JSON value for the version.
 * @param where - location used in the failure.
 * @returns the version entry.
 */
function parseVersion(value: unknown, where: string): ReleaseNote {
  if (!isPlainRecord(value)) fail(`${where} must be an object`)
  rejectUnknownKeys(value, VERSION_KEYS, where)
  const id = value.id
  if (typeof id !== 'string' || !isReleaseDate(id)) fail(`${where}.id must be a YYYY-MM-DD date`)
  if (typeof value.confirmed !== 'boolean') fail(`${where}.confirmed must be a boolean`)
  const headline = value.headline === undefined ? undefined : parseItem(value.headline, `${where}.headline`)
  return {
    id,
    confirmed: value.confirmed,
    ...(headline === undefined ? {} : { headline }),
    features: parseGroup(value.features, `${where}.features`),
    improvements: parseGroup(value.improvements, `${where}.improvements`),
    fixes: parseGroup(value.fixes, `${where}.fixes`),
  }
}

/**
 * Read the notes file.
 * @param value - parsed JSON.
 * @returns versions in file order, including unconfirmed entries.
 */
export function parseReleaseNotes(value: unknown): ReleaseNote[] {
  if (!isPlainRecord(value)) fail('root must be an object')
  rejectUnknownKeys(value, ROOT_KEYS, 'root')
  if (!Array.isArray(value.versions)) fail('versions must be an array')
  const notes = value.versions.map((version, index) => parseVersion(version, `versions[${index}]`))
  const seen = new Set<string>()
  for (const note of notes) {
    if (seen.has(note.id)) fail(`duplicate id ${note.id}`)
    seen.add(note.id)
  }
  return notes
}

/**
 * Confirmed versions, newest id first.
 * @param notes - parsed versions.
 * @returns the versions the client may show.
 */
export function visibleReleaseNotes(notes: readonly ReleaseNote[]): ReleaseNote[] {
  return notes.filter(note => note.confirmed).sort((left, right) => left.id < right.id ? 1 : -1)
}

/**
 * Choose the notes language from the active locale id.
 * @param language - active locale id.
 * @returns English for `en` and `en-*`, otherwise Chinese.
 */
export function noteLanguage(language: string): 'zh' | 'en' {
  return language === 'en' || language.startsWith('en-') ? 'en' : 'zh'
}

/**
 * Sentence for the active notes language.
 * @param item - change sentence.
 * @param language - notes language.
 * @returns English when it is present, otherwise Chinese.
 */
export function noteText(item: ReleaseNoteItem, language: 'zh' | 'en'): string {
  return language === 'en' && item.en !== undefined ? item.en : item.zh
}

/**
 * Newest confirmed id.
 * @param notes - parsed versions.
 * @returns the id, or undefined when no confirmed version exists.
 */
export function latestConfirmedId(notes: readonly ReleaseNote[]): string | undefined {
  return visibleReleaseNotes(notes)[0]?.id
}

/** Versions parsed from the bundled notes file. */
export const bundledReleaseNotes = parseReleaseNotes(raw)

/** Newest confirmed id in the bundled file, when one exists. */
export const bundledLatestConfirmedId = latestConfirmedId(bundledReleaseNotes)
