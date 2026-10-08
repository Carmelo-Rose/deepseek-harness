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
import ScriptCutRuntime from '../src/index.ts'
import { taskSchema, type Task } from '../src/data.ts'
import type { ScriptCutTaskId } from '../src/types.ts'
import { readJson, writeJson } from '../src/files.ts'

let ctx: Context
let root: string
let id: ScriptCutTaskId
let runtimeFiber: Awaited<ReturnType<Context['plugin']>>
const spawn = vi.fn<(spec: SubprocessSpawnSpec) => SubprocessHandle>()
const owner = SessionId('script-cut-owner')
const other = SessionId('other-owner')
const edl = { source: 'source.mp4', shotlog: 'source.index/场记.md', script: '甲。乙。', states: { 主推: '白帽' }, free_states: ['无'], voice: { engine: 'edge-tts', name: 'zh-CN-XiaoxiaoNeural', rate: '+0%', gap: 0.25 }, beats: [1, 2].map(i => ({ id: i, text: i === 1 ? '甲。' : '乙。', state: '主推', state_after: '主推', src: [i, i + 0.8], core: [i + 0.1, i + 0.5], action: '扶帽→放手', support: '示意', gap: '不能证明效果', reason: '动作到位', keys: [], alt: [] })) }

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'script-cut-task-'))
  id = randomUUID() as ScriptCutTaskId
  ctx = new Context()
  // These tests exercise persistence and admission before calculators can run.
  spawn.mockReset()
  ctx.provide('subprocess', { spawn } as never)
  ctx.provide('jobs', {} as never)
  const task: Task = { id, sessionId: owner, source: edl.source, sourceName: 'source.mp4', script: edl.script, requirements: '', createdAt: '2026-10-06T00:00:00Z', currentVersion: 1, nextVersion: 3, versions: [{ version: 1, directory: 'v1', review: '已核对', createdAt: '2026-10-06T00:00:00Z' }], stage: 'ready', error: '', candidate: null }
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
