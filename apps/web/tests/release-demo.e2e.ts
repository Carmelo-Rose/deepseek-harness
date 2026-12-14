/** Opt in on a production workstation with FFmpeg, Chromium and the built Web profile. */
import { execFile } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { root } from '../scripts/release-demo/recipe.ts'

const exec = promisify(execFile)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function eventTargets(value: unknown): unknown[] {
  if (!isRecord(value) || !Array.isArray(value.events)) throw new Error('timeline is missing events')
  const targets: unknown[] = []
  for (const event of value.events) {
    const item: unknown = event
    targets.push(isRecord(item) ? item.target : undefined)
  }
  return targets
}

function announcementPage(value: unknown): { date: string; id: string; video: string; poster: string } {
  if (!isRecord(value) || typeof value.date !== 'string' || !Array.isArray(value.pages)) {
    throw new Error('announcement is missing pages')
  }
  const page: unknown = value.pages[0]
  if (!isRecord(page) || typeof page.id !== 'string' || typeof page.video !== 'string' || typeof page.poster !== 'string') {
    throw new Error('announcement page is missing media')
  }
  return { date: value.date, id: page.id, video: page.video, poster: page.poster }
}
it.skipIf(process.env.DSH_RECORD_DEMO_E2E !== '1')('records an isolated draft and recuts without overwriting its review', async () => {
  const script = join(root, 'apps/web/scripts/release-demo/index.ts')
  const record = async (...args: string[]) => {
    const { stdout } = await exec(process.execPath, [script, ...args, '--date', '2026-12-14'], { cwd: root })
    const announcement = /^公告草稿 (.+)$/m.exec(stdout)?.[1]
    if (!announcement) throw Error('missing announcement')
    return dirname(announcement)
  }
  const review = await record()
  const run = resolve(review, '..')
  if (dirname(run) !== join(root, '.local/release-demos') || !/^product-set-[A-Za-z0-9]{6}$/.test(basename(run))) {
    throw Error('unexpected recording directory')
  }
  try {
    const read = async (file: string): Promise<unknown> => {
      const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
      return parsed
    }
    const timeline = await read(join(run, 'timeline.json'))
    expect(eventTargets(timeline)).not.toContain('发送消息')
    const second = await record('--recut', run, '--speed', '1.25')
    expect(second).not.toBe(review)
    for (const dir of [review, second]) {
      const page = announcementPage(await read(join(dir, 'announcement.json')))
      const folder = join(dir, 'release-media', page.date, page.id)
      expect((await readFile(join(folder, page.video))).toString('ascii', 4, 8)).toBe('ftyp')
      expect((await readFile(join(folder, page.poster))).readUInt16BE(0)).toBe(0xffd8)
      expect(await read(join(dir, 'review.json'))).toMatchObject({ status: 'pending', recording: 'draft' })
    }
  } finally { await rm(run, { recursive: true, force: true }) }
}, 180_000)
