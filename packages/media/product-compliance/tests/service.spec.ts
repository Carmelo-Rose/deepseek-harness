/** Real Loader paths for source ownership, durable reports, and background cancellation. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Service, type Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { JobId } from '@deepseek-ai/dsh-jobs'
import type { ComplianceReportId } from '../src/types.ts'
import { bootCompliance } from './fixtures/composition.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.unstubAllEnvs()
})

async function root(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'dsh-compliance-'))
  cleanup.push(async () => { await rm(path, { recursive: true, force: true }) })
  return path
}

async function context(path: string, baseUrl?: string, roots: Array<{ id: string; label: string; path: string }> = []): Promise<Context> {
  vi.stubEnv('DSH_COMPLIANCE_TEST_KEY', 'fixture-key')
  const ctx = await bootCompliance(path, { roots, ...(baseUrl === undefined ? {} : { visionBaseUrl: baseUrl }) })
  cleanup.push(async () => { await ctx.fiber.dispose() })
  return ctx
}

async function owner(ctx: Context, name = 'owner') {
  return (await ctx.agents.create({ sessionId: SessionId(name), agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
}

async function model(hold: boolean | number = false, failFirst = false) {
  const requests: string[] = []
  let enter: (() => void) | undefined
  const entered = new Promise<void>((resolve) => { enter = resolve })
  let release: (() => void) | undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const server: Server = createServer((request, response) => {
    void (async () => {
      const chunks: Uint8Array[] = []
      for await (const chunk of request) {
        const bytes: unknown = chunk
        if (!(bytes instanceof Uint8Array)) throw new Error('Fixture expected request bytes')
        chunks.push(bytes)
      }
      requests.push(Buffer.concat(chunks).toString('utf8'))
      if (hold === true || (typeof hold === 'number' && requests.length >= hold)) {
        enter?.()
        await released
      }
      if (response.destroyed) return
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(failFirst && requests.length === 1 ? { invalid: true } : { findings: [] }) } }] }))
    })().catch(() => { response.destroy() })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  cleanup.push(async () => {
    release?.()
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => { server.close((error) => { if (error) reject(error); else resolve() }) })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Fixture server did not bind TCP')
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests, entered, release: () => { release?.() } }
}

describe('product inspection service through the Loader', () => {
  it('reopens shutdown work as interrupted while retaining each committed product', async () => {
    const endpoint = await model(2)
    const path = await root()
    const source = join(path, 'materials')
    for (const folder of ['A', 'B']) {
      await mkdir(join(source, folder), { recursive: true })
      await writeFile(join(source, folder, '标题.txt'), 'MINISO 帽子')
    }
    const roots = [{ id: 'p', label: 'P盘', path: source }]
    const ctx = await context(path, endpoint.baseUrl, roots)
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'drive', rootId: 'p', relativePath: '', grouping: 'subfolders' },
    }, new AbortController().signal)
    await endpoint.entered
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).products[0]?.state).toBe('completed')
    await ctx.fiber.dispose()
    endpoint.release()
    const restarted = await context(path, endpoint.baseUrl, roots)
    const restoredOwner = (await restarted.agents.resume({ resumeSessionId: agent.session.id,
      agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
    const report = await restarted.productCompliance.report(restoredOwner, { reportId: started.reportId })
    expect(report.state).toBe('interrupted')
    expect(report.products.map(product => product.state)).toEqual(['completed', 'running'])
    const resumed = await restarted.productCompliance.resume(restoredOwner, { reportId: started.reportId })
    await restarted.jobs.wait(JobId(resumed.jobId), 10_000, restoredOwner.id)
    expect((await restarted.productCompliance.report(restoredOwner, { reportId: report.id })).state).toBe('completed')
    expect(endpoint.requests).toHaveLength(3)
  })

  it('freezes Session material, logs real HTTP model I/O, exports Excel, and denies foreign report reads', async () => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl)
    const first = await owner(ctx)
    const second = await owner(ctx, 'second-owner')
    const file = await ctx.attachments.saveFile({ data: new TextEncoder().encode('MINISO 名创优品 棉质帽子'), name: '标题.txt' })
    first.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'file', attachment: file }] }), { surfaceOp: 'append' })
    const started = await ctx.productCompliance.start(first, { source: { kind: 'session', attachmentIds: [file.attachmentId], grouping: 'single' } }, new AbortController().signal)
    expect((await ctx.jobs.wait(JobId(started.jobId), 10_000, first.id)).status).toBe('completed')
    const report = await ctx.productCompliance.report(first, { reportId: started.reportId })
    expect(report.state).toBe('completed')
    expect(report.products[0]?.findings.some(finding => finding.status === 'needs-evidence')).toBe(true)
    expect(endpoint.requests[0]).toContain('棉质帽子')
    expect(first.session.snapshotEvents().filter(event => event.type === 'productCompliance/model-input')).toHaveLength(1)
    expect(first.session.snapshotEvents().filter(event => event.type === 'productCompliance/model-output')).toHaveLength(1)
    expect(first.session.snapshotEvents().filter(event => event.type === 'productCompliance/report-published').at(-1)?.data).toMatchObject({ reportId: started.reportId, state: 'completed' })
    await expect(ctx.productCompliance.report(second, { reportId: started.reportId })).rejects.toThrow('unavailable in this Session')
    await expect(ctx.productCompliance.prepare(second, { source: { kind: 'session', attachmentIds: [file.attachmentId], grouping: 'single' } }, new AbortController().signal)).rejects.toThrow('not present in this Session')
    const workbook = await ctx.productCompliance.exportReport(first, { reportId: started.reportId })
    expect(workbook.name).toMatch(/\.xlsx$/u)
    expect([...workbook.data.slice(0, 2)]).toEqual([80, 75])
    const asset = report.products[0]?.assets[0]
    if (asset === undefined) throw new Error('No evidence asset')
    expect(new TextDecoder().decode((await ctx.productCompliance.asset(first, { reportId: report.id, assetId: asset.id }, new AbortController().signal)).data)).toContain('MINISO')
    await expect(ctx.productCompliance.asset(second, { reportId: report.id, assetId: asset.id }, new AbortController().signal)).rejects.toThrow('unavailable')
    expect(await ctx.productCompliance.list(second, {})).toEqual([])
  })

  it('rediscovers an offline source and never changes its original files', async () => {
    const path = await root()
    const source = join(path, 'drive')
    const ctx = await context(path, undefined, [{ id: 'p', label: 'P盘', path: source }])
    const agent = await owner(ctx)
    expect((await ctx.productCompliance.capabilities(agent, {})).roots[0]?.available).toBe(false)
    await mkdir(join(source, 'sku-1'), { recursive: true })
    await writeFile(join(source, 'sku-1', '说明.txt'), '原始文案')
    expect((await ctx.productCompliance.capabilities(agent, {})).roots[0]?.available).toBe(true)
    expect((await ctx.productCompliance.browse(agent, { rootId: 'p', relativePath: '' })).entries[0]?.name).toBe('sku-1')
    const preview = await ctx.productCompliance.prepare(agent, { source: { kind: 'drive', rootId: 'p', relativePath: 'sku-1', grouping: 'single' }, partOverrides: [{ relativePath: '说明.txt', part: 'detail' }] }, new AbortController().signal)
    expect(preview.products[0]?.assets[0]?.part).toBe('detail')
    expect(preview.products[0]?.coverage.find(item => item.part === 'detail')?.status).toBe('complete')
    expect(preview.products[0]?.coverage.find(item => item.part === 'main')?.status).toBe('missing')
    expect(await readFile(join(source, 'sku-1', '说明.txt'), 'utf8')).toBe('原始文案')
    await expect(ctx.productCompliance.browse(agent, { rootId: 'p', relativePath: '../' })).rejects.toThrow('Invalid relative')
    await expect(ctx.productCompliance.browse(agent, { rootId: 'z', relativePath: '' })).rejects.toThrow('Unknown material source')
  })

  it('cancels in-flight model work and retains interrupted evidence for an explicit continuation', async () => {
    const endpoint = await model(true)
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'session', attachmentIds: [], text: '测试文案', grouping: 'single' } }, new AbortController().signal)
    await endpoint.entered
    expect(await ctx.productCompliance.cancel(agent, { reportId: started.reportId })).toEqual({ cancelled: true })
    endpoint.release()
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('cancelled')
    const resumed = await ctx.productCompliance.resume(agent, { reportId: started.reportId })
    expect(resumed.reportId).toBe(started.reportId)
    expect(resumed.jobId).not.toBe(started.jobId)
    expect((await ctx.jobs.wait(JobId(resumed.jobId), 10_000, agent.id)).status).toBe('completed')
  })

  it('serves conversation tools without running detection again for a follow-up query', async () => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const result = await ctx.agents.withInitiator(agent, () => ctx.tools.execute({
      agent, signal: new AbortController().signal, callId: ToolCallId('inspection-check'), name: 'product_compliance_check', arguments: { text: 'MINISO 帽子' },
    }))
    expect(result.isError).toBe(false)
    const acknowledgement = result.value as { reportId: ComplianceReportId; jobId: string }
    await ctx.jobs.wait(JobId(acknowledgement.jobId), 10_000, agent.id)
    const before = endpoint.requests.length
    const read = await ctx.agents.withInitiator(agent, () => ctx.tools.execute({
      agent, signal: new AbortController().signal, callId: ToolCallId('inspection-report'), name: 'product_compliance_report', arguments: { reportId: acknowledgement.reportId },
    }))
    expect(read.isError).toBe(false)
    expect(read.value).toContain('needs-evidence')
    expect(endpoint.requests).toHaveLength(before)
  })

  it('keeps a product failure resumable instead of marking the whole batch complete', async () => {
    const endpoint = await model(false, true)
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'session', attachmentIds: [], text: 'MINISO 帽子', grouping: 'single' } }, new AbortController().signal)
    expect((await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)).status).toBe('failed')
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('failed')
    const resumed = await ctx.productCompliance.resume(agent, { reportId: started.reportId })
    await ctx.jobs.wait(JobId(resumed.jobId), 10_000, agent.id)
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('completed')
  })

  it('serializes a cancellation behind an unfinished resume admission', async () => {
    const endpoint = await model(true)
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'session', attachmentIds: [], text: 'MINISO 帽子', grouping: 'single' } }, new AbortController().signal)
    await endpoint.entered
    await ctx.productCompliance.cancel(agent, { reportId: started.reportId })
    let enter: (() => void) | undefined
    let release: (() => void) | undefined
    const entered = new Promise<void>((resolve) => { enter = resolve })
    const released = new Promise<void>((resolve) => { release = resolve })
    cleanup.push(async () => { release?.() })
    class WaitingCredentials extends Service {
      constructor(inner: Context) { super(inner, 'credentials') }
      async resolve() { enter?.(); await released; return { value: 'fixture-key' } }
    }
    await ctx.plugin(WaitingCredentials)
    const resuming = ctx.productCompliance.resume(agent, { reportId: started.reportId })
    await entered
    const cancelling = ctx.productCompliance.cancel(agent, { reportId: started.reportId })
    release?.()
    await resuming
    await cancelling
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('cancelled')
    expect(ctx.jobs.list(agent.id).some(job => job.status === 'running')).toBe(false)
    endpoint.release()
  })

  it('drains a pending admission before disposal and cannot start a job after its owner closes', async () => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const session = agent.session
    let enter: (() => void) | undefined
    let release: (() => void) | undefined
    const entered = new Promise<void>((resolve) => { enter = resolve })
    const released = new Promise<void>((resolve) => { release = resolve })
    cleanup.push(async () => { release?.() })
    const flush = ctx.sessions.flush.bind(ctx.sessions)
    const spy = vi.spyOn(ctx.sessions, 'flush').mockImplementation(async (value) => {
      if (value.snapshotEvents().some(event => event.type === 'productCompliance/report-published')) { enter?.(); await released }
      return await flush(value)
    })
    const starting = ctx.productCompliance.start(agent, { source: { kind: 'session', attachmentIds: [], text: 'MINISO 帽子', grouping: 'single' } }, new AbortController().signal)
      .then(value => ({ value }), (error: unknown) => ({ error }))
    await entered
    const disposing = ctx.fiber.dispose()
    release?.()
    const result = await starting
    await disposing
    spy.mockRestore()
    expect('error' in result).toBe(true)
    expect(session.snapshotEvents().some(event => event.type === 'job/registered')).toBe(false)
  })
})
