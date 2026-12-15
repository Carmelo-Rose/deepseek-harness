/** Atomic JSON commits and byte-range media responses for local task files. */
import { createReadStream } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { basename } from 'node:path'

/**
 * Commit a task manifest without exposing partially written JSON.
 * @param file - destination owned by the task.
 * @param value - serializable task data.
 * @returns resolves after replacement.
 */
export async function writeJson(file: string, value: object): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  await rename(temporary, file)
}
/**
 * Read an untrusted durable JSON document for caller validation.
 * @param file - absolute file path.
 * @returns parsed JSON.
 */
export async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'))
}
/**
 * Stream a media file with single-range seeking and HEAD support.
 * @param request - GET or HEAD request from the authenticated Connection.
 * @param file - task-resolved media path.
 * @param mime - explicit media type.
 * @returns a 200, 206, 304 or 416 response.
 */
export async function mediaResponse(request: Request, file: string, mime: string): Promise<Response> {
  const info = await stat(file, { bigint: true })
  const size = Number(info.size)
  const digest = createHash('sha256').update([file, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join('\0')).digest('hex')
  const etag = `W/"${digest}"`
  const cacheHeaders = { 'cache-control': 'private, no-cache, must-revalidate', etag }
  const condition = request.headers.get('if-none-match')
  if (condition?.split(',').some((value) => {
    const candidate = value.trim()
    return candidate === '*' || candidate === etag || `W/${candidate}` === etag
  })) return new Response(null, { status: 304, headers: cacheHeaders })
  let start = 0
  let end = size - 1
  // A weak metadata validator cannot satisfy If-Range.
  const raw = request.headers.has('if-range') ? null : request.headers.get('range')
  if (raw !== null) {
    const match = /^bytes=(\d*)-(\d*)$/u.exec(raw)
    if (match === null || (match[1] === '' && match[2] === '')) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    if (match[1] === '') start = Math.max(0, size - Number(match[2]))
    else { start = Number(match[1]); if (match[2] !== '') end = Math.min(end, Number(match[2])) }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
  }
  const headers: Record<string, string> = { 'content-type': mime, 'accept-ranges': 'bytes', 'content-length': String(Math.max(0, end - start + 1)), ...cacheHeaders }
  if (raw !== null) headers['content-range'] = `bytes ${start}-${end}/${size}`
  if (new URL(request.url).searchParams.has('download')) {
    const name = basename(file)
    const fallback = name.replace(/[^\w.-]/gu, '_')
    headers['content-disposition'] = `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`
  }
  if (request.method === 'HEAD') return new Response(null, { status: raw === null ? 200 : 206, headers })
  if (size === 0) return new Response(new Uint8Array(0), { status: 200, headers })
  const stream = createReadStream(file, { start, end })
  const abort = (): void => { stream.destroy() }
  request.signal.addEventListener('abort', abort, { once: true })
  stream.once('close', () => { request.signal.removeEventListener('abort', abort) })
  if (request.signal.aborted) abort()
  const body = Readable.toWeb(stream, { strategy: { highWaterMark: 1 } }) as ReadableStream<Uint8Array>
  return new Response(body, { status: raw === null ? 200 : 206, headers })
}
