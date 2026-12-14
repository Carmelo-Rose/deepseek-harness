import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { digest, viewport } from './recipe.ts'

export interface Shot { start: number; title: string; zoom: number; x: number; y: number }
export interface Timeline {
  shots: Shot[]
  frames: { time: number; name: string; sha256?: string }[]
  events: { time: number; action: string; x: number; y: number; target?: string }[]
  end: number
  poster: number
  cut?: { from: number; to: number }
}

/** Times are monotonic milliseconds since recording started. Coordinates are viewport CSS pixels. */
export async function camera(page: Page, run: string) {
  const folder = join(run, 'frames')
  await mkdir(folder)
  const timeline: Timeline = { shots: [], frames: [], events: [], end: 0, poster: 0 }
  const session = await page.context().newCDPSession(page)
  let x = 845, y = 535
  await page.evaluate(() => {
    const cursor = document.createElement('div')
    cursor.id = 'record-pointer'
    cursor.style.cssText = 'position:fixed;pointer-events:none;left:845px;top:535px;z-index:2147483647'
    cursor.innerHTML = '<svg width="28" height="34" viewBox="0 0 30 35" style="filter:drop-shadow(0 2px 2px #16223555)"><path fill="#162235" stroke="#fff" stroke-width="2" stroke-linejoin="round" d="M2 2L4 28L11 21L17 33L23 30L17 18L28 18Z"/></svg>'
    document.body.append(cursor)
    document.addEventListener('pointermove', (e) => {
      cursor.style.left = e.clientX + 'px'
      cursor.style.top = e.clientY + 'px'
    }, true)
    document.addEventListener('pointerdown', () => {
      const dot = document.createElement('i')
      dot.style.cssText = 'position:absolute;top:-22px;left:-22px;width:44px;height:44px;border-radius:100%;border:3px solid #3478ff;background:#3675ff30'
      cursor.append(dot)
      const ripple = dot.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.35)', opacity: 0 }], { duration: 390 })
      ripple.onfinish = () => dot.remove()
    }, true)
  })
  const origin = performance.now()
  const now = () => Math.round(performance.now() - origin)
  let failure: unknown
  const pending = new Set<Promise<void>>()
  let stopped = false
  session.on('Page.screencastFrame', (event) => {
    if (stopped) return
    const name = String(timeline.frames.length).padStart(7, '0') + '.jpg'
    const data = Buffer.from(event.data, 'base64')
    timeline.frames.push({ time: now(), name, sha256: digest(data) })
    const save = writeFile(join(folder, name), data)
      .then(async () => { if (!stopped) await session.send('Page.screencastFrameAck', { sessionId: event.sessionId }) })
      .catch((error: unknown) => { failure = error })
    pending.add(save)
    void save.then(() => pending.delete(save))
  })
  await session.send('Page.startScreencast', { format: 'jpeg', quality: 96, maxWidth: viewport.width, maxHeight: viewport.height })
  const pause = async (ms: number) => { await page.waitForTimeout(ms); if (failure) throw failure }
  async function still() {
    const data = await page.screenshot({ type: 'jpeg', quality: 96 })
    const name = String(timeline.frames.length).padStart(7, '0') + '.jpg'
    const time = now()
    timeline.frames.push({ time, name, sha256: digest(data) })
    await writeFile(join(folder, name), data)
    return time
  }
  async function move(toX: number, toY: number, duration = 440) {
    const start = now(), left = x, top = y
    for (;;) {
      const a = Math.min(1, (now() - start) / duration)
      const eased = a * a * (3 - 2 * a)
      x = left + (toX - left) * eased
      y = top + (toY - top) * eased
      await page.mouse.move(x, y)
      timeline.events.push({ action: 'move', time: now(), x, y })
      if (a === 1) break
      await pause(14)
    }
  }
  async function click(target: string, locator: Locator) {
    await locator.scrollIntoViewIfNeeded()
    const box = await locator.boundingBox()
    if (!box) throw Error('找不到操作目标 ' + target)
    await move(box.x + box.width / 2, box.y + box.height / 2)
    await pause(110)
    const time = now()
    await locator.click({ timeout: 5000 })
    timeline.events.push({ action: 'click', time, x, y, target })
    await pause(330)
  }
  function shot(title: string, zoom = 1, focusX = 640, focusY = 400) {
    timeline.shots.push({ title, start: now(), zoom, x: focusX, y: focusY })
  }
  async function finish() {
    timeline.end = now()
    stopped = true
    try { await session.send('Page.stopScreencast') } finally {
      await Promise.all(pending)
      await writeFile(join(run, 'timeline.json'), JSON.stringify(timeline))
    }
    if (failure) throw failure
    if (!timeline.frames.length) throw Error('浏览器未返回录像帧')
  }
  return { now, move, click, pause, shot, still, finish, timeline }
}
export type Camera = Awaited<ReturnType<typeof camera>>
