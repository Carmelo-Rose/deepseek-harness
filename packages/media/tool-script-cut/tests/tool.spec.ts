import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolPlugin from '@deepseek-ai/dsh-tool-script-cut'
import { z } from 'zod'

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let scriptCut: Record<'create' | 'prepare' | 'probe' | 'trim', ReturnType<typeof vi.fn>>
let callNumber: number
const agent = { id: 'script-cut-agent', session: { id: 'script-cut-session' } } as never

beforeEach(async () => {
  ctx = new Context()
  scriptCut = { create: vi.fn(), prepare: vi.fn(), probe: vi.fn(), trim: vi.fn() }
  callNumber = 0
  ctx.provide('scriptCut', scriptCut as never)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  fiber = await ctx.plugin(ToolPlugin)
})

async function execute(argumentsValue: Record<string, unknown>) {
  return await executeToolFixture(ctx, {
    callId: `script-cut-${++callNumber}` as never, name: 'script_cut', arguments: argumentsValue,
    signal: new AbortController().signal, agent,
  })
}

afterEach(async () => {
  await fiber.dispose()
  await ctx.fiber.dispose()
})

describe('script_cut schema', () => {
  it('registers pick and trim actions with a view schema for both modes', () => {
    const schema = ctx.tools.schemas().find(s => s.name === 'script_cut')
    const parameters = z.record(z.string(), z.unknown()).parse(schema?.parameters)
    const properties = z.record(z.string(), z.unknown()).parse(parameters['properties'])
    const action = z.record(z.string(), z.unknown()).parse(properties['action'])
    const actionEnums = z.array(z.string()).parse(action['enum'])
    expect(actionEnums).toContain('probe')
    expect(actionEnums).toContain('trim')

    const output = z.record(z.string(), z.unknown()).parse(ctx.tools.get('script_cut')?.output.schema)
    const outputProperties = z.record(z.string(), z.unknown()).parse(output['properties'])
    const view = z.record(z.string(), z.unknown()).parse(outputProperties['view'])
    const viewProperties = z.record(z.string(), z.unknown()).parse(view['properties'])
    const mode = z.record(z.string(), z.unknown()).parse(viewProperties['mode'])
    expect(z.array(z.string()).parse(mode['enum'])).toEqual(['pick', 'trim'])
    const trim = z.record(z.string(), z.unknown()).parse(viewProperties['trim'])
    expect(z.array(z.unknown()).parse(trim['oneOf'])).not.toHaveLength(0)
  })
})

describe('script_cut trim mode', () => {
  it('creates an explicit trim task without a script or preparation job', async () => {
    scriptCut.create.mockResolvedValue('trim-task')
    const result = await execute({ action: 'create', mode: 'trim', sourcePath: 'D:/videos/take.mov' })
    expect(result).toMatchObject({ isError: false, value: { taskId: 'trim-task', mode: 'trim' }, meta: { mode: 'trim' } })
    expect(scriptCut.create).toHaveBeenCalledWith({ mode: 'trim', sourcePath: 'D:/videos/take.mov' }, agent, expect.any(AbortSignal))
    expect(scriptCut.prepare).not.toHaveBeenCalled()
  })

  it('routes probe results with their transcript-based recommendation', async () => {
    const probe = {
      duration: 90, talkRatio: 0.75, speech: [[0, 12], [14, 60]], transcript: null,
      overlap: null, recommendation: 'ask', transcriptionAvailable: false,
    }
    scriptCut.probe.mockResolvedValue(probe)
    const result = await execute({ action: 'probe', taskId: 'trim-task' })
    expect(result).toMatchObject({ isError: false, value: { taskId: 'trim-task', probe } })
    expect(scriptCut.probe).toHaveBeenCalledWith('trim-task', 'script-cut-session', expect.any(AbortSignal))
  })

  it('forwards the trim version fence and validated overrides', async () => {
    scriptCut.trim.mockResolvedValue({ taskId: 'trim-task', jobId: 'job', directory: 'v1', candidateVersion: 1 })
    const result = await execute({
      action: 'trim', taskId: 'trim-task', baseVersion: 0, retake: 'both',
      keep: '13.3-13.6,40-41.5', drop: '22.7-38.2', noiseDb: -25, pauseSeconds: 1.2,
    })
    expect(result).toMatchObject({ isError: false, value: { candidateVersion: 1 } })
    expect(scriptCut.trim).toHaveBeenCalledWith('trim-task', 0, {
      retake: 'both', keep: '13.3-13.6,40-41.5', drop: '22.7-38.2', noiseDb: -25, pauseSeconds: 1.2,
    }, agent)
  })

  it.each([
    { keep: '-1-2' },
    { drop: '3-2' },
    { noiseDb: 1 },
    { pauseSeconds: 0 },
  ])('rejects unsafe or invalid trim arguments before runtime dispatch (%o)', async (overrides) => {
    const result = await execute({ action: 'trim', taskId: 'trim-task', baseVersion: 0, ...overrides })
    expect(result).toMatchObject({ isError: true })
    expect(scriptCut.trim).not.toHaveBeenCalled()
  })
})

describe('script_cut is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.schemas().map(s => s.name)).toContain('script_cut')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('script_cut')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolPlugin)
  })
})
