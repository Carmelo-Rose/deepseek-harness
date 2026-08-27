import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emitPipelineTiming,
  setPipelineTimingSink,
  timeStage,
  type PipelineTimingEvent,
} from '../src/timing.ts'

describe('pipeline timing', () => {
  afterEach(() => {
    setPipelineTimingSink(undefined)
  })

  it('emits one JSON event per stage through the sink', async () => {
    const events: PipelineTimingEvent[] = []
    setPipelineTimingSink(event => events.push(event))
    const value = await timeStage('comfy.upload', { detail: 'a.jpg', stem: 'a' }, async () => 'ok')
    expect(value).toBe('ok')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      kind: 'product-pipeline.timing',
      stage: 'comfy.upload',
      ok: true,
      detail: 'a.jpg',
      stem: 'a',
    })
    expect(events[0]?.ms).toBeGreaterThanOrEqual(0)
    expect(events[0]?.at).toMatch(/^\d{4}-\d{2}-\d{2}T/u)
  })

  it('records failure and rethrows', async () => {
    const events: PipelineTimingEvent[] = []
    setPipelineTimingSink(event => events.push(event))
    await expect(timeStage('cutout', { folderKey: 'x' }, async () => {
      throw new Error('boom')
    })).rejects.toThrow('boom')
    expect(events).toEqual([expect.objectContaining({
      stage: 'cutout',
      ok: false,
      folderKey: 'x',
      error: 'boom',
    })])
  })

  it('defaults to console.info JSON lines', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    emitPipelineTiming('run', 12.6, true, { folderKey: '测试222' })
    expect(info).toHaveBeenCalledWith(expect.stringContaining('"kind":"product-pipeline.timing"'))
    expect(info).toHaveBeenCalledWith(expect.stringContaining('"ms":13'))
    info.mockRestore()
  })
})
