import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SubprocessHandle, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { JobId, type JobHooks, type JobSpec } from '@deepseek-ai/dsh-jobs'
import ScriptCutRuntime from '../src/index.ts'
import { taskSchema, type Task } from '../src/data.ts'
import type { ScriptCutTaskId } from '../src/types.ts'
import { readJson, writeJson } from '../src/files.ts'

let ctx: Context
let root: string
let id: ScriptCutTaskId
let runtimeFiber: Awaited<ReturnType<Context['plugin']>>
const spawn = vi.fn<(spec: SubprocessSpawnSpec) => SubprocessHandle>()
const start = vi.fn<(spec: JobSpec) => JobId>()
let calculation: JobHooks | undefined
let route: ((request: Request) => Promise<Response>) | undefined
const owner = SessionId('script-cut-owner')
const other = SessionId('other-owner')
const edl = { source: 'source.mp4', shotlog: 'source.index/场记.md', script: '甲。乙。', states: { 主推: '白帽' }, free_states: ['无'], voice: { engine: 'edge-tts', name: 'zh-CN-XiaoxiaoNeural', rate: '+0%', gap: 0.25 }, beats: [1, 2].map(i => ({ id: i, text: i === 1 ? '甲。' : '乙。', state: '主推', state_after: '主推', src: [i, i + 0.8], core: [i + 0.1, i + 0.5], action: '扶帽→放手', support: '示意', gap: '不能证明效果', reason: '动作到位', keys: [], alt: [] })) }

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'script-cut-task-'))
  id = randomUUID() as ScriptCutTaskId
  ctx = new Context()
  // These tests exercise persistence and admission before calculators can run.
  spawn.mockReset()
  start.mockReset(); calculation = undefined
  route = undefined
  start.mockImplementation((spec) => {
    const job = JobId('script-cut-1')
    calculation = spec.run({ id: job, append: () => {}, updateProgress: () => {} })
    return job
  })
  ctx.provide('subprocess', { spawn } as never)
  ctx.provide('jobs', { start } as never)
  ctx.provide('connection', { fetch: { register: (entry: { fetch: (request: Request) => Promise<Response> }) => {
    route = entry.fetch
    return async () => { route = undefined }
  } } } as never)
  const task: Task = { id, mode: 'pick', sessionId: owner, source: edl.source, sourceName: 'source.mp4', script: edl.script, requirements: '', createdAt: '2026-10-06T00:00:00Z', currentVersion: 1, nextVersion: 3, versions: [{ version: 1, directory: 'v1', review: '已核对', createdAt: '2026-10-06T00:00:00Z' }], stage: 'ready', error: '', candidate: null }
  await mkdir(join(root, id), { recursive: true })
  await writeJson(join(root, id, 'task.json'), task)
  for (const version of [1, 2]) {
    const dir = join(root, id, `v${version}`)
    await mkdir(join(dir, 'out'), { recursive: true })
    await writeJson(join(dir, 'edl.json'), edl)
    await writeFile(join(dir, 'out/cut_report.json'), JSON.stringify(edl.beats.map(b => ({ ...b, out: [b.id - 1, b.id], vo: [b.id - 1, b.id], speed: 1, note: '' }))))
    await writeJson(join(dir, 'out/selfcheck.json'), { pass: true, items: [], weak: [], review: [] })
    for (const file of ['参考剪辑_无字幕.mp4', '样片_配音字幕.mp4', '原片代理.mp4', '自检_逐句.jpg', '自检_切点.jpg']) await writeFile(join(dir, 'out', file), 'fixture media')
  }
  await ctx.plugin(SkillRegistry)
  runtimeFiber = await ctx.plugin(ScriptCutRuntime, { rootDir: root, sourceRoots: [root], scriptsDir: resolve('packages/media/script-cut/skill/scripts') })
  await ctx.scriptCut.view(id, owner)
  await writeJson(join(root, id, 'task.json'), { ...task, stage: 'reviewing', candidate: { version: 2, directory: 'v2', baseVersion: 1, beatId: 2 } })
})
afterEach(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
it('publishes a reviewed candidate, restores the prior version and keeps version files identical', async () => {
  const old = await readFile(join(root, id, 'v1/edl.json'), 'utf8')
  const published = await ctx.scriptCut.publish(id, 2, '逐句和切点图已核对，效果仅示意', owner)
  expect(published.currentVersion).toBe(2)
  expect(published.beats[1]?.gap).toBe('不能证明效果')
  await ctx.scriptCut.restore(id, 1, 2, owner)
  expect((await ctx.scriptCut.view(id, owner)).currentVersion).toBe(1)
  expect((await ctx.scriptCut.view(id, owner, 2)).selectedVersion).toBe(2)
  expect(await readFile(join(root, id, 'v1/edl.json'), 'utf8')).toBe(old)
  expect(taskSchema.parse(await readJson(join(root, id, 'task.json'))).nextVersion).toBe(3)
})
it('publishes a single-sentence candidate without a cut-point image', async () => {
  const single = { ...edl, script: '甲。', beats: edl.beats.slice(0, 1) }
  await writeJson(join(root, id, 'v2/edl.json'), single)
  await writeJson(join(root, id, 'v2/out/cut_report.json'), single.beats.map(b => ({ ...b, out: [0, 1], vo: [0, 1], speed: 1, note: '' })))
  await rm(join(root, id, 'v2/out/自检_切点.jpg'))
  expect((await ctx.scriptCut.publish(id, 2, '逐句图已核对，单句没有切点', owner)).currentVersion).toBe(2)
})
it('lists recent sources with their creation time and owning session, reviewable only by that session', async () => {
  expect(await ctx.scriptCut.recent(owner)).toEqual([expect.objectContaining({ id, createdAt: '2026-10-06T00:00:00Z', sessionId: owner, canReview: true })])
  expect(await ctx.scriptCut.recent(other)).toEqual([expect.objectContaining({ id, sessionId: owner, canReview: false })])
})
it.each(['自检_逐句.jpg', '自检_切点.jpg'])('refuses publication when a multi-sentence candidate lacks %s', async (file) => {
  await rm(join(root, id, 'v2/out', file))
  await expect(ctx.scriptCut.publish(id, 2, '已核对', owner)).rejects.toThrow('ENOENT')
  expect((await ctx.scriptCut.view(id, owner)).currentVersion).toBe(1)
})
it('refuses a must-fix keyword timing until each sentence is explained, ignoring tolerable offsets', async () => {
  const sync = [
    { beat: 1, word: '甲', picture: 1.5, voice: 0.5, delta: 1, shift: 1, must: true },
    { beat: 2, word: '乙', picture: 1.5, voice: 1, delta: 0.5, shift: 0.5, must: false },
  ]
  await writeJson(join(root, id, 'v2/out/selfcheck.json'), { pass: true, items: [], weak: [], review: [], sync })
  await expect(ctx.scriptCut.publish(id, 2, '逐句和切点图已核对', owner)).rejects.toThrow('#1 不修：<reason>')
  await expect(ctx.scriptCut.publish(id, 2, '#1 不修：', owner)).rejects.toThrow('keyword timing')
  expect((await ctx.scriptCut.view(id, owner)).currentVersion).toBe(1)
  const published = await ctx.scriptCut.publish(id, 2, '逐句和切点图已核对\n#1 不修：往后挪会切掉戴帽动作', owner)
  expect(published.currentVersion).toBe(2)
  expect(published.beats.map(beat => beat.sync)).toEqual([[{ word: '甲', delta: 1, must: true }], [{ word: '乙', delta: 0.5, must: false }]])
  expect(published.beats[0]?.vo).toEqual([0, 1])
  expect(new URLSearchParams(published.media.cut.split('?')[1]).get('asset')).toBe('reference')
  expect(new URLSearchParams(published.media.voice.split('?')[1]).get('asset')).toBe('voice')
  expect(published.media.sample).toContain('download')
  expect((await ctx.scriptCut.view(id, owner, 1)).beats.every(beat => beat.sync.length === 0)).toBe(true)
})
it('refuses a stale review, failed checks, missing visual review and foreign-session access', async () => {
  await expect(ctx.scriptCut.publish(id, 1, '已看图', owner)).rejects.toThrow('candidate changed')
  await expect(ctx.scriptCut.publish(id, 2, '', owner)).rejects.toThrow('visual review')
  await writeJson(join(root, id, 'v2/out/selfcheck.json'), { pass: false, items: [], weak: [], review: [] })
  await expect(ctx.scriptCut.publish(id, 2, '已看图', owner)).rejects.toThrow('failed checks')
  await expect(ctx.scriptCut.view(id, other)).rejects.toThrow('another session')
  expect((await ctx.scriptCut.view(id, owner)).currentVersion).toBe(1)
})
it('rejects modification of another sentence or an obsolete base version before subprocess admission', async () => {
  const agent = { session: { id: owner } } as Agent
  const changed = structuredClone(edl)
  changed.beats[0]!.reason = '改了别句'
  await expect(ctx.scriptCut.render(id, 1, JSON.stringify(changed.beats), 2, agent)).rejects.toThrow('only the selected sentence')
  await expect(ctx.scriptCut.render(id, 0, JSON.stringify(edl.beats), 2, agent)).rejects.toThrow('current version changed')
  await expect(ctx.scriptCut.render(id, 1, JSON.stringify(edl.beats), 2, agent, { 主推: '红帽' }))
    .rejects.toThrow('existing product roles cannot be changed')
  expect((await ctx.scriptCut.view(id, owner)).currentVersion).toBe(1)
})
it('rejects an omitted source range, truncated core and missing material disclosure before rendering', async () => {
  const agent = { session: { id: owner } } as Agent
  for (const patch of [{ src: null }, { core: [0, 5] }, { gap: '' }]) {
    const beats = edl.beats.map(beat => ({ ...beat, ...(beat.id === 2 ? patch : {}) }))
    await expect(ctx.scriptCut.render(id, 1, JSON.stringify(beats), 2, agent)).rejects.toThrow('sentence 2')
  }
  expect(spawn).not.toHaveBeenCalled()
  expect((await ctx.scriptCut.view(id, owner)).currentVersion).toBe(1)
})
it('serializes competing restores and reads published results after a fresh runtime opens', async () => {
  await ctx.scriptCut.publish(id, 2, '已看图', owner)
  const results = await Promise.allSettled([ctx.scriptCut.restore(id, 1, 2, owner), ctx.scriptCut.restore(id, 1, 2, owner)])
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  await ctx.fiber.dispose()
  ctx = new Context(); ctx.provide('subprocess', {} as never); ctx.provide('jobs', {} as never)
  await ctx.plugin(SkillRegistry)
  runtimeFiber = await ctx.plugin(ScriptCutRuntime, { rootDir: root, sourceRoots: [root], scriptsDir: resolve('packages/media/script-cut/skill/scripts') })
  expect((await ctx.scriptCut.view(id, owner)).beats).toHaveLength(2)
})
it('recovers unfinished selection as retryable while retaining the published video', async () => {
  await runtimeFiber.dispose()
  const task = taskSchema.parse(await readJson(join(root, id, 'task.json')))
  await writeJson(join(root, id, 'task.json'), { ...task, stage: 'selecting' })
  runtimeFiber = await ctx.plugin(ScriptCutRuntime, {
    rootDir: root, sourceRoots: [root], scriptsDir: resolve('packages/media/script-cut/skill/scripts'),
  })
  const view = await ctx.scriptCut.view(id, owner)
  expect(view.stage).toBe('interrupted')
  expect(view.currentVersion).toBe(1)
  expect(view.beats).toHaveLength(2)
})
it('registers the packaged skill and removes its provider with the owning runtime', async () => {
  const skill = await ctx.skills.get('script-cut')
  expect(skill?.content).toContain('beatsJson')
  expect(skill?.content).toContain('动作核心不能截')
  const runtime = ctx.scriptCut
  await runtimeFiber.dispose()
  expect(await ctx.skills.get('script-cut')).toBeUndefined()
  await expect(runtime.writeShotlog(id, '不能在卸载后写入', owner)).rejects.toThrow('stopping')
})
it('waits for foreground frame extraction cleanup when the runtime unloads', async () => {
  let exit: (() => void) | undefined
  let release: (() => void) | undefined
  let entered: (() => void) | undefined
  const started = new Promise<void>((resolve) => { entered = resolve })
  const rangeEmpty = new Promise<boolean>((resolve) => { release = () =>{  resolve(true) } })
  const done = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    exit = () =>{  resolve({ exitCode: null, signal: 'SIGTERM' }) }
  })
  spawn.mockImplementation((spec) => {
    const terminate = (): void => { exit?.() }
    spec.signal?.addEventListener('abort', terminate, { once: true })
    entered?.()
    return { stdin: undefined, stdout: undefined, stderr: undefined, control: undefined, collected: {}, done,
      terminate, waitForExit: () => rangeEmpty }
  })
  const image = ctx.scriptCut.timeline(id, 1, 2, owner, new AbortController().signal)
  const settledImage = image.catch((error: unknown) => error)
  await started
  let disposed = false
  const disposal = ctx.fiber.dispose().then(() => { disposed = true })
  await done
  await Promise.resolve()
  expect(disposed).toBe(false)
  release?.()
  await disposal
  expect(await settledImage).toBeInstanceOf(Error)
})

async function trimFixture(directory: string, variants = true): Promise<void> {
  const names = variants ? ['去停顿', '去停顿_留第一遍'] : ['去停顿']
  await mkdir(join(directory, 'out'), { recursive: true })
  await writeJson(join(directory, 'out/segments.json'), {
    source: edl.source, duration: 10,
    params: { noise: -30, min_silence: 0.15, pause: 0.8, head: 0.1, tail: 0.15, end_tail: 0.4, retake: 'both' },
    keep: [], drop: [], speech: [[1, 4], [6, 9]], transcript: ['演员重拍文案', '演员重拍文案'],
    retakes: [{ earlier: [1, 4], later: [6, 9], similarity: 0.8, auto: true }],
    variants: Object.fromEntries(names.map((name, i) => [name, {
      file: `${name}.mp4`, sheet: `${name.replace('去停顿', '切点')}.jpg`, keep: i === 0 ? 'later' : 'earlier',
      segments: i === 0 ? [[6, 9]] : [[1, 4]], cuts: i === 0
        ? [{ from: 0, to: 6, reason: '重拍，留后一遍' }, { from: 9, to: 10, reason: '停顿' }]
        : [{ from: 0, to: 1, reason: '停顿' }, { from: 4, to: 10, reason: '重拍，留第一遍' }], length: 3, rendered: 3.04,
    }])),
  })
  for (const name of names) {
    await writeFile(join(directory, 'out', `${name}.mp4`), 'trimmed media')
    await writeFile(join(directory, 'out', `${name.replace('去停顿', '切点')}.jpg`), 'cut-point image')
  }
}
function subprocessResult(done: Promise<void>, stdout = ''): SubprocessHandle {
  return { stdin: undefined, stdout: undefined, stderr: undefined, control: undefined,
    collected: { stdout: { readFrom: () => ({ text: stdout }) } } as never,
    done: done.then(() => ({ exitCode: 0, signal: null })), terminate: () => {}, waitForExit: async () => true }
}
async function unpublishedTask(): Promise<void> {
  const task = taskSchema.parse(await readJson(join(root, id, 'task.json')))
  await writeJson(join(root, id, 'task.json'), { ...task, currentVersion: 0, versions: [], candidate: null, stage: 'created' })
}
it('reads a task without mode as pick and keeps its published review', async () => {
  const { mode: _mode, ...old } = taskSchema.parse(await readJson(join(root, id, 'task.json')))
  await writeJson(join(root, id, 'task.json'), old)
  expect(await ctx.scriptCut.view(id, owner)).toMatchObject({ mode: 'pick', trim: null, currentVersion: 1 })
})
it('imports explicit trim tasks without a script or pick calculators', async () => {
  const sourcePath = join(root, '口播.mp4')
  await writeFile(sourcePath, 'imported source')
  const agent = { id: owner, session: { id: owner } } as Agent
  const created = await ctx.scriptCut.create({ mode: 'trim', sourcePath }, agent, new AbortController().signal)
  expect(await ctx.scriptCut.view(created, owner)).toMatchObject({ mode: 'trim', script: '', stage: 'created', currentVersion: 0, trim: null })
  expect(spawn).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
  await expect(ctx.scriptCut.create({ sourcePath }, agent, new AbortController().signal)).rejects.toThrow('provide a script and exactly one sourcePath or recentTask')
})
it('returns a validated speech probe without changing the task workflow', async () => {
  const probe = { duration: 10, talkRatio: 0.7, speech: [[1, 8]], transcript: null, overlap: null, recommendation: 'ask', transcriptionAvailable: false }
  spawn.mockReturnValue(subprocessResult(Promise.resolve(), JSON.stringify(probe)))
  expect(await ctx.scriptCut.probe(id, owner, new AbortController().signal)).toEqual(probe)
  expect(spawn.mock.calls[0]?.[0].argv.slice(2)).toEqual([edl.source, '--probe', '--json', `--script=${edl.script}`])
  expect((await ctx.scriptCut.view(id, owner)).mode).toBe('pick')
  spawn.mockReturnValue(subprocessResult(Promise.resolve(), JSON.stringify({ ...probe, speech: [[8, 1]] })))
  await expect(ctx.scriptCut.probe(id, owner, new AbortController().signal)).rejects.toThrow()
})
it.each([{ keep: '--retake=off' }, { drop: '3-1' }, { keep: '1-1' }, { drop: '-1-2' }, { pauseSeconds: 0 }, { noiseDb: Infinity }, { noiseDb: 1 }])('rejects invalid trim overrides before subprocess admission: %j', async (request) => {
  await expect(ctx.scriptCut.trim(id, 1, request, { session: { id: owner } } as Agent)).rejects.toThrow()
  expect(spawn).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
})
it('trims into new candidates, inspects both cut-point images and publishes original-audio variants', async () => {
  await unpublishedTask()
  spawn.mockImplementation(spec => subprocessResult(trimFixture(spec.argv[3]!)))
  const agent = { id: owner, session: { id: owner } } as Agent
  const first = await ctx.scriptCut.trim(id, 0, { retake: 'both', keep: '2-3,4-5', drop: '5-6', noiseDb: -25, pauseSeconds: 1.1 }, agent)
  expect(first).toMatchObject({ candidateVersion: 3, directory: join(root, id, 'v3') })
  expect((await calculation?.done)?.status).toBe('completed')
  expect(spawn.mock.calls[0]?.[0].argv.slice(2)).toEqual([edl.source, first.directory, '--retake=both', '--keep=2-3,4-5', '--drop=5-6', '--noise=-25', '--pause=1.1'])
  const inspection = await ctx.scriptCut.inspect(id, owner, 3)
  expect(inspection).toMatchObject({ mode: 'trim', edlJson: '', timingJson: '', selfcheckJson: '', catalog: [] })
  expect(inspection.checkImages).toEqual([join(first.directory, 'out/切点.jpg'), join(first.directory, 'out/切点_留第一遍.jpg')])
  expect((await ctx.scriptCut.inspect(id, owner)).directory).toBe(first.directory)
  await expect(ctx.scriptCut.publish(id, 3, '', owner)).rejects.toThrow('visual review')
  await rm(join(first.directory, 'out/切点_留第一遍.jpg'))
  await expect(ctx.scriptCut.publish(id, 3, '已看过两版切点图', owner)).rejects.toThrow('ENOENT')
  await writeFile(join(first.directory, 'out/切点_留第一遍.jpg'), 'cut-point image')
  const view = await ctx.scriptCut.publish(id, 3, '已看过两版切点图，原声完整', owner)
  expect(view).toMatchObject({ mode: 'trim', beats: [], checks: [], media: { voice: '', sample: '', edl: '' } })
  expect(view.trim?.variants.map(variant => variant.keep)).toEqual(['later', 'earlier'])
  expect(new URLSearchParams(view.media.cut.split('?')[1]).get('variant')).toBe('去停顿')
  expect(new URLSearchParams(view.media.reference.split('?')[1]).get('variant')).toBe('去停顿')
  expect(view.trim?.variants[0]).toMatchObject({ length: 3, rendered: 3.04, cuts: [{ from: 0, to: 6, reason: '重拍，留后一遍' }, { from: 9, to: 10, reason: '停顿' }] })
  expect((await route?.(new Request(`http://localhost/${view.trim?.variants[0]?.video}`, { method: 'HEAD' })))?.status).toBe(200)
  expect((await route?.(new Request(`http://localhost/${view.trim?.variants[0]?.checkImage}`)))?.headers.get('content-type')).toBe('image/jpeg')
  const badRoute = new URL(`http://localhost/${view.trim?.variants[0]?.video}`)
  badRoute.searchParams.set('variant', 'invalid')
  expect((await route?.(new Request(badRoute)))?.status).toBe(400)
  const committed = await readFile(join(first.directory, 'out/segments.json'), 'utf8')
  spawn.mockImplementation(spec => subprocessResult(trimFixture(spec.argv[3]!, false)))
  const next = await ctx.scriptCut.trim(id, 3, {}, agent)
  expect(next.candidateVersion).toBe(4)
  expect((await calculation?.done)?.status).toBe('completed')
  expect(spawn.mock.calls[1]?.[0].argv.slice(2)).toEqual([edl.source, next.directory])
  expect((await ctx.scriptCut.view(id, owner)).currentVersion).toBe(3)
  await expect(ctx.scriptCut.publish(id, 3, '旧图', owner)).rejects.toThrow('candidate changed')
  await ctx.scriptCut.publish(id, 4, '已核对切点图', owner)
  await ctx.scriptCut.restore(id, 3, 4, owner)
  expect((await ctx.scriptCut.view(id, owner)).trim?.variants).toHaveLength(2)
  expect(await readFile(join(first.directory, 'out/segments.json'), 'utf8')).toBe(committed)
  const saved = JSON.parse(committed) as { variants: Record<string, unknown> }
  saved.variants = Object.fromEntries(Object.entries(saved.variants).reverse())
  await writeJson(join(first.directory, 'out/segments.json'), saved)
  const reordered = await ctx.scriptCut.view(id, owner)
  expect(reordered.trim?.variants.map(variant => variant.id)).toEqual(['去停顿_留第一遍', '去停顿'])
  expect(new URLSearchParams(reordered.media.cut.split('?')[1]).get('variant')).toBe('去停顿')
})
it('refuses trimming a published pick task and fails candidates whose output metadata is invalid', async () => {
  const agent = { id: owner, session: { id: owner } } as Agent
  await expect(ctx.scriptCut.trim(id, 1, {}, agent)).rejects.toThrow('published pick')
  await unpublishedTask()
  spawn.mockImplementation(spec => subprocessResult((async () => {
    await trimFixture(spec.argv[3]!)
    const file = join(spec.argv[3]!, 'out/segments.json')
    const result = await readJson(file)
    await writeJson(file, { ...(result as Record<string, unknown>), source: 'foreign-source.mp4' })
  })()))
  await ctx.scriptCut.trim(id, 0, {}, agent)
  expect((await calculation?.done)?.status).toBe('failed')
  expect(await ctx.scriptCut.view(id, owner)).toMatchObject({ currentVersion: 0, stage: 'failed' })
  await expect(ctx.scriptCut.prepare(id, agent)).rejects.toThrow('trim tasks')
  await expect(ctx.scriptCut.render(id, 0, JSON.stringify(edl.beats), undefined, agent)).rejects.toThrow('trim tasks')
})
