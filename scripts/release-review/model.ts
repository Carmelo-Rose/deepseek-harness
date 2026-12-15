/** File contracts for local release-demo review. */
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'

export const root = resolve(import.meta.dirname, '../..')
export const work = join(root, '.local/release-reviews')
const text = z.string().trim().min(1)
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const sha = z.string().regex(/^[a-f0-9]{40}$/)
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).refine(s => !reserved.test(s))
const image = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*\.(png|jpe?g|webp)$/).refine(s => !reserved.test(s))
const label = z.strictObject({ zh: text, en: text.optional() })
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open') }),
  z.strictObject({ kind: z.literal('template'), templateId: id }),
  z.strictObject({ kind: z.literal('example'), templateId: id, imageUrl: image, parameters: z.record(z.string(), z.string()) }),
])
const page = z.strictObject({
  id, title: label, summary: label, action: action.optional(),
  video: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*\.(mp4|webm|gif)$/).refine(s => !reserved.test(s)), poster: image,
})
export const layout = z.enum(['card', 'dialog'])
const announcement = z.strictObject({ date: z.iso.date(), mode: layout, pages: z.tuple([page]) })
export const topicsSchema = z.array(z.strictObject({
  id, commit: sha, title: text, reason: text, steps: z.array(text).min(1),
  access: z.string(), mode: z.enum(['draft', 'live', 'reuse']), paid: z.boolean(), entry: text,
  recipe: z.enum(['product-set', 'manual']), estimate: text,
})).refine(items => new Set(items.map(item => item.id)).size === items.length, '重复选题')
export type Topic = z.infer<typeof topicsSchema>[number]
export const verdict = z.enum(['approve', 'rework', 'skip'])
const snapshot = z.object({ digest: hash, page, files: z.record(z.string(), hash) })
export type Snapshot = z.infer<typeof snapshot>
const item = z.object({
  topic: topicsSchema.element, take: text.optional(), revision: z.number().int().nonnegative(),
  state: z.enum(['selected', 'recording', 'pending', 'approve', 'rework', 'skip']),
  identity: hash.optional(), preview: hash.optional(),
})
export type Item = z.infer<typeof item>
export const project = z.object({
  date: z.iso.date(), base: sha, candidate: sha, layout, items: z.array(item), selected: z.boolean(),
  log: z.array(z.object({ at: text, id: text, event: text, reason: z.string(), revision: z.number(),
    snapshot: snapshot.optional(), date: z.iso.date(), candidate: sha })),
})
export type Project = z.infer<typeof project>

/**
 * Read a plain JSON file without following a final symlink.
 * @param path - local file under review.
 * @returns data for the caller's schema parser.
 */
export function json(path: string): unknown {
  if (!lstatSync(path).isFile()) throw Error('需要普通文件 ' + path)
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

/**
 * Replace an entire local document only after the staged write succeeds.
 * @param path - destination in the project directory.
 * @param value - serializable document.
 */
export function save(path: string, value: unknown) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  renameSync(temp, path)
}

/** @param bytes - content to fingerprint.
 * @returns lowercase SHA-256.
 */
export const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
/**
 * @param take - local review directory.
 * @param date - validated version date.
 * @param key - validated feature ID.
 * @returns the directory after excluding symlinked descendants.
 */
export function mediaDir(take: string, date: string, key: string) {
  const path = join(take, 'release-media', date, key)
  for (const dir of [take, join(take, 'release-media'), join(take, 'release-media', date), path]) {
    if (!lstatSync(dir).isDirectory()) throw Error('素材目录不能使用链接')
  }
  return path
}

/**
 * @param p - candidate and version date.
 * @param row - selected feature with an attached take.
 * @returns the approved fields and fingerprints, excluding local production metadata.
 */
export function inspect(p: Project, row: Item): Snapshot {
  if (!row.take) throw Error('尚未制作')
  const entry = announcement.parse(json(join(row.take, 'announcement.json')))
  const current = entry.pages[0]
  if (entry.date !== p.date || row.topic.id !== current.id) throw Error('公告日期或功能 ID 不符')
  const dir = mediaDir(row.take, p.date, current.id)
  const names = [current.video, current.poster]
  if (current.action?.kind === 'example') names.push(current.action.imageUrl)
  const files: Record<string, string> = {}
  for (const name of names) {
    const path = join(dir, name)
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size === 0) throw Error('素材为空或不是普通文件 ' + name)
    const data = readFileSync(path)
    let valid = false
    if (name.endsWith('.mp4')) valid = data.toString('ascii', 4, 8) === 'ftyp'
    else if (name.endsWith('.webm')) valid = data.subarray(0, 4).toString('hex') === '1a45dfa3'
    else if (name.endsWith('.gif')) valid = /^GIF8[79]a/.test(data.toString('ascii', 0, 6))
    else if (name.endsWith('.png')) valid = data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    else if (name.endsWith('.webp')) {
      valid = data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP'
    } else valid = data[0] === 255 && data[1] === 216 && data[2] === 255
    if (!valid) throw Error('素材格式与文件名不符 ' + name)
    files[name] = sha256(data)
  }
  const body = { date: p.date, candidate: p.candidate, revision: row.revision, page: current, files }
  return { digest: sha256(JSON.stringify(body)), page: current, files }
}
