/**
 * Request text and screenshot checks for the feature-request route.
 * Limits are security constants: they are not deployment configuration.
 */

/** Maximum title length, in characters. */
export const TITLE_LIMIT = 120
/** Maximum description length, in characters. */
export const DESCRIPTION_LIMIT = 8000
/** Maximum recorded page length, in characters. */
export const PAGE_LIMIT = 500
/** Maximum recorded submitter-name length, in characters. */
export const NAME_LIMIT = 80
/** Maximum decoded screenshot size, in bytes. */
export const SCREENSHOT_LIMIT = 2_000_000
/** Maximum JSON request body, in bytes. */
export const BODY_LIMIT = 4 * 1024 * 1024

/** Image types the route accepts. The bytes must match the declared type. */
export type ScreenshotMediaType = 'image/png' | 'image/jpeg' | 'image/webp'

/** One decoded screenshot ready to upload. */
export interface DecodedScreenshot {
  /** Raw image bytes. */
  readonly bytes: Buffer
  /** Media type confirmed against the magic bytes. */
  readonly mediaType: ScreenshotMediaType
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG = [0xff, 0xd8, 0xff]
const RIFF = [0x52, 0x49, 0x46, 0x46]
const WEBP = [0x57, 0x45, 0x42, 0x50]
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/**
 * Collapse a title to one line.
 * @param value - raw title from the request.
 * @returns the title, or undefined when it is empty or longer than {@link TITLE_LIMIT}.
 */
export function sanitizeTitle(value: string): string | undefined {
  const line = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ {2,}/g, ' ').trim()
  if (line.length === 0 || line.length > TITLE_LIMIT) return undefined
  return line
}

/**
 * Keep a description's newlines and drop other control characters.
 * @param value - raw description from the request.
 * @returns the description, or undefined when it is empty or longer than {@link DESCRIPTION_LIMIT}.
 */
export function sanitizeDescription(value: string): string | undefined {
  const kept = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').trim()
  if (kept.length === 0 || kept.length > DESCRIPTION_LIMIT) return undefined
  return kept
}

/**
 * Keep a short submitter name.
 * @param value - raw name from the request.
 * @returns the name, possibly empty, never longer than {@link NAME_LIMIT}.
 */
export function sanitizeName(value: string): string {
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return cleaned.length > NAME_LIMIT ? cleaned.slice(0, NAME_LIMIT) : cleaned
}

/**
 * Keep a page path. Query strings are dropped so a login `token=` never lands in the issue.
 * @param value - raw page from the request.
 * @returns a path, or `/` when the value is empty or still contains `token=`.
 */
export function sanitizePage(value: string): string {
  const path = value.split('?')[0]?.split('#')[0] ?? ''
  const cleaned = path.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (cleaned.length === 0 || /token=/i.test(cleaned)) return '/'
  return cleaned.length > PAGE_LIMIT ? cleaned.slice(0, PAGE_LIMIT) : cleaned
}

/**
 * Decode a base64 screenshot and check its magic bytes.
 * @param mediaType - declared image type.
 * @param data - standard base64, without a `data:` prefix.
 * @param maxBytes - decoded size ceiling.
 * @returns the bytes, or undefined when the payload is not an accepted image within the ceiling.
 */
export function decodeScreenshot(mediaType: string, data: string, maxBytes: number): DecodedScreenshot | undefined {
  if (data.length === 0 || data.length % 4 !== 0 || !BASE64.test(data)) return undefined
  const bytes = Buffer.from(data, 'base64')
  if (bytes.byteLength > maxBytes) return undefined
  const kind = screenshotKind(bytes)
  if (kind === undefined || kind !== mediaType) return undefined
  return { bytes, mediaType: kind }
}

/** Inputs for the issue body. The metadata lines stay Chinese because the queue label is Chinese. */
export interface IssueBodyInput {
  /** Description already checked by {@link sanitizeDescription}. */
  readonly description: string
  /** Login name. Empty records as 未知 when the display name is also empty. */
  readonly submitterName: string
  /** Human name. */
  readonly submitterDisplayName: string
  /** Server timestamp in ISO 8601. */
  readonly submittedAt: string
  /** Sanitized page path. */
  readonly page: string
}

/**
 * Render the GitHub issue body: the description, then submitter, time, and page.
 * @param input - checked request fields and the server clock.
 * @returns the issue body. A screenshot, when present, is inserted later, ahead of the metadata.
 */
export function renderIssueBody(input: IssueBodyInput): string {
  return `${input.description}\n\n---\n提交人：${submitterLine(input.submitterDisplayName, input.submitterName)}\n时间：${input.submittedAt}\n页面：${input.page}\n`
}

/** Place a hosted image ahead of the metadata block. */
export function insertScreenshot(body: string, url: string): string {
  const marker = '\n\n---\n提交人：'
  const at = body.lastIndexOf(marker)
  const image = `\n\n![screenshot](${url})`
  if (at < 0) return `${body}${image}\n`
  return `${body.slice(0, at)}${image}${body.slice(at)}`
}

function submitterLine(displayName: string, name: string): string {
  if (displayName !== '' && name !== '') return `${displayName}（${name}）`
  if (displayName !== '') return displayName
  if (name !== '') return name
  return '未知'
}

function matches(bytes: Buffer, offset: number, magic: readonly number[]): boolean {
  if (bytes.length < offset + magic.length) return false
  return magic.every((byte, index) => bytes[offset + index] === byte)
}

function screenshotKind(bytes: Buffer): ScreenshotMediaType | undefined {
  if (matches(bytes, 0, PNG)) return 'image/png'
  if (matches(bytes, 0, JPEG)) return 'image/jpeg'
  if (matches(bytes, 0, RIFF) && matches(bytes, 8, WEBP)) return 'image/webp'
  return undefined
}
