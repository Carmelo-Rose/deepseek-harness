import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import type { Timeline } from './camera.ts'
import { digest, viewport } from './recipe.ts'

const fps = 30
const frameMs = 1000 / fps
export function editList(t: Timeline, speed: number) {
  const { cut } = t
  const first = t.shots[0]
  if (!first || !t.frames.length || t.end <= first.start || !Number.isFinite(speed) || speed <= 0
    || (cut && (cut.from < first.start || cut.to < cut.from || cut.to >= t.end))) throw Error('缺少完整录制时间线')
  const frames: string[] = []
  const ready = t.events.find(event => event.action === 'templates-ready')
  const waited = Number.parseInt(ready?.target ?? '', 10)
  const loading = ready && waited > 1100 ? { from: ready.time - waited + 360, to: ready.time } : undefined
  const skips = [loading, cut].filter(interval => interval !== undefined)
  let cursor = 0
  const shots = t.shots.map((shot, i) => {
    const end = t.shots[i + 1]?.start ?? t.end
    const startFrame = frames.length
    const step = frameMs * (i === t.shots.length - 1 ? 1 : speed)
    for (let at = shot.start; at < end; at += step) {
      for (const skip of skips) if (at >= skip.from && at < skip.to) at = skip.to
      if (at >= end) break
      while (cursor + 1 < t.frames.length && t.frames[cursor + 1]!.time <= at) cursor++
      frames.push(t.frames[cursor]!.name)
    }
    const title = loading && shot.start <= loading.from && end > loading.from
      ? '选择货号和整套 · 已省略等待' : shot.title
    return { ...shot, title, startFrame, count: frames.length - startFrame }
  }).filter(shot => shot.count > 0)
  const index = shots.findLastIndex(shot => shot.start <= t.poster)
  const chosen = shots[Math.max(0, index)]!
  const poster = chosen.startFrame + Math.min(chosen.count - 1, Math.round(chosen.count * 0.55))
  return { shots, frames, poster, fps, skips }
}

async function ffmpeg(cwd: string, args: string[], frames?: string[], originals?: Timeline['frames']) {
  const child = spawn('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args],
    { cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
  let message = ''
  child.stderr.setEncoding('utf8').on('data', (chunk) => { message = (message + String(chunk)).slice(-1600) })
  child.stdin.on('error', () => {})
  const done = once(child, 'close').catch((error: Error) => { message = error.message; return [1] })
  try {
    if (frames) {
      const hashes = new Map(originals?.map(frame => [frame.name, frame.sha256] as const))
      let previous = '', image: Buffer = Buffer.alloc(0)
      for (const name of frames) {
        if (name !== previous) {
          if (!/^\d+\.jpg$/.test(name)) throw Error('帧文件名无效')
          image = await readFile(join(cwd, 'frames', name))
          const expected = hashes.get(name)
          if (expected !== undefined && expected !== digest(image)) throw Error('原始录像帧已改变，请重新录制')
          previous = name
        }
        if (child.stdin.destroyed) break
        if (!child.stdin.write(image)) {
          await new Promise<void>((resolve) => {
            const resume = () => {
              child.stdin.off('drain', resume)
              child.stdin.off('close', resume)
              resolve()
            }
            child.stdin.once('drain', resume)
            child.stdin.once('close', resume)
          })
        }
      }
    }
    child.stdin.end()
    const [code] = await done
    if (code !== 0) throw Error('FFmpeg 未能生成视频 ' + message)
  } finally { if (child.exitCode === null) child.kill() }
}

/** Keep static waits as variable-duration frames in the private original. */
export async function archive(run: string, timeline: Timeline) {
  const lines = timeline.frames.map(({ name, time }, i) => {
    const duration = Math.max(1, (timeline.frames[i + 1]?.time ?? timeline.end) - time)
    return 'file frames/' + name + '\noption framerate 1000\nduration ' + (duration / 1000).toFixed(3)
  })
  lines.push('file frames/' + timeline.frames.at(-1)!.name + '\noption framerate 1000')
  await writeFile(join(run, 'raw.ffconcat'), 'ffconcat version 1.0\n' + lines.join('\n') + '\n')
  await ffmpeg(run, ['-f', 'concat', '-safe', '0', '-i', 'raw.ffconcat', '-fps_mode', 'vfr', '-an',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', 'raw.mp4'])
}

type Edit = ReturnType<typeof editList>
function motion(shots: Edit['shots'], key: 'zoom' | 'x' | 'y') {
  let value = String(shots[0]![key])
  for (let i = 1; i < shots.length; i++) {
    const prev = shots[i - 1]!, next = shots[i]!
    const duration = Math.min(10, next.count)
    const u = '(on-' + next.startFrame + ')/' + duration
    const ease = '(1-cos(PI*min(1,' + u + ')))/2'
    value = 'if(lt(on,' + next.startFrame + '),' + value + ',' + prev[key] + '+(' + (next[key] - prev[key]) + ')*' + ease + ')'
  }
  return value
}

export async function render(run: string, dest: string, page: Page, timeline: Timeline, speed: number) {
  const edit = editList(timeline, speed)
  await writeFile(join(dest, 'edit.json'), JSON.stringify(edit, null, 2))
  await page.setViewportSize({ width: viewport.width, height: 88 })
  await page.setContent('<style>body{margin:0;display:flex;align-items:flex-start;justify-content:center;padding-top:6px}div{background:#17243bf7;border-radius:14px;padding:12px 21px;color:#fff;font:600 24px/32px system-ui;white-space:nowrap}b{color:#99c9ff;font:bold 18px Arial;margin-right:16px}</style><div><b></b><span></span></div>')
  const inputs = ['-framerate', String(fps), '-f', 'image2pipe', '-vcodec', 'mjpeg', '-i', 'pipe:0']
  const expr = (key: 'zoom' | 'x' | 'y') => motion(edit.shots, key)
  const filters = ["[0:v]scale=2560:1600:flags=lanczos,zoompan=z='" + expr('zoom')
    + "':x='clip(2*(" + expr('x') + ")-iw/zoom/2,0,iw-iw/zoom)':y='clip(2*(" + expr('y')
    + ")-ih/zoom/2,0,ih-ih/zoom)':d=1:s=1280x800:fps=30[v0]"]
  for (const [i, shot] of edit.shots.entries()) {
    const name = join(dest, 'caption-' + i + '.png')
    const accelerated = speed > 1 && i < edit.shots.length - 1
    await page.locator('b').evaluate((node, text) => { node.textContent = text },
      String(i + 1).padStart(2, '0') + ' / ' + String(edit.shots.length).padStart(2, '0'))
    await page.locator('span').evaluate((node, text) => { node.textContent = text }, shot.title + (accelerated ? ' · 已加速' : ''))
    await page.screenshot({ path: name, omitBackground: true })
    inputs.push('-i', name)
    filters.push('[' + 'v' + i + '][' + (i + 1) + ":v]overlay=0:H-h:enable='between(n,"
      + shot.startFrame + ',' + (shot.startFrame + shot.count - 1) + ")'[v" + (i + 1) + ']')
  }
  const video = join(dest, 'demo.mp4')
  await ffmpeg(run, [...inputs, '-filter_complex', filters.join(';'), '-map', '[v' + edit.shots.length + ']',
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', video], edit.frames, timeline.frames)
  await ffmpeg(run, ['-i', video, '-vf', 'select=eq(n\\,' + edit.poster + ')', '-frames:v', '1', '-q:v', '2', join(dest, 'cover.jpg')])
  return edit.frames.length / fps
}
