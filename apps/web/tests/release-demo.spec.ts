import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { editList } from '../scripts/release-demo/edit.ts'
import { digest, options, product, verifiedResults } from '../scripts/release-demo/recipe.ts'

const date = ['--date', '2026-12-14']
it('keeps the default offline and requires an explicit paid take with authorized inputs', () => {
  expect(options(date).mode.kind).toBe('draft')
  expect(options([...date, '--input', 'photos', '--reuse', 'prior']).mode.kind).toBe('reuse')
  expect(options([...date, '--input', 'photos', '--live', '--allow-paid']).mode.kind).toBe('live')
  for (const flags of [['--live'], ['--allow-paid'], ['--live', '--allow-paid'], ['--input', 'photos', '--live'],
    ['--input', 'photos', '--live', '--allow-paid', '--reuse', 'prior'], ['--reuse', 'prior']]) {
    expect(() => options([...date, ...flags])).toThrow()
  }
  expect(() => options(['--date', '2026-02-29'])).toThrow()
})

it('omits generation and template waits while preserving the final hold and a result cover', () => {
  const shot = { zoom: 1, x: 640, y: 400 }
  const timeline = {
    shots: [{ ...shot, start: 0, title: '选择模板' }, { ...shot, start: 3000, title: '生成' },
      { ...shot, start: 60_000, title: '已省略等待 · 本次生成结果' }],
    events: [{ time: 3000, target: '2000 ms', action: 'templates-ready', x: 0, y: 0 }],
    frames: [0, 1800, 3000, 5000, 60_000].map(time => ({ time, name: String(time) + '.jpg' })),
    cut: { from: 4000, to: 60_000 }, poster: 61_000, end: 63_000,
  }
  const edit = editList(timeline, 2)
  expect(edit.frames).not.toContain('1800.jpg')
  expect(edit.frames).not.toContain('5000.jpg')
  expect(edit.frames[edit.poster]).toBe('60000.jpg')
  expect(edit.shots.at(-1)?.count).toBeCloseTo(90, -1)
  expect(edit.shots[0]?.title).toContain('已省略等待')
  expect(() => editList({ ...timeline, end: 0 }, 1)).toThrow()
})

it('requires the original live job, matching input and template, and intact files for replay', async () => {
  const run = await mkdtemp(join(tmpdir(), 'release-demo-'))
  onTestFinished(async () => { await rm(run, { recursive: true, force: true }) })
  const bytes = Buffer.from('fixture')
  const files = ['主图', 'SKU', 'images'].map(dir => ({ path: dir + '/01.jpg', sha256: digest(bytes) }))
  const key = { product, inputs: [{ name: 'cap.jpg', hash: digest(bytes) }], template: [{ name: 'template.json', hash: 'v1' }], prompt: 'draft' }
  const jobId = 'product-set-abc'
  const request = { relativePath: product.code, workflowId: product.template, range: 'all', parameters: product.parameters, mainBackend: 'cloud' }
  const job = {
    id: jobId, status: 'completed', sourceManifest: key.inputs, request, published: files, cloudConfig: { model: 'fixture' },
    settled: { jobId, overall: 'succeeded', relativePath: product.code, publishedFiles: files.map(file => file.path) },
  }
  const write = async (path: string, value: object) => writeFile(join(run, path), JSON.stringify(value))
  await mkdir(join(run, 'home/storages'), { recursive: true })
  const save = async () => write('home/storages/product_jobs.json', { tables: { jobs: { [jobId]: job } } })
  await save()
  await write('request.json', { mode: 'live', key })
  await write('result.json', { jobId, files })
  for (const file of files) {
    const path = join(run, 'output', product.code, file.path)
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, bytes)
  }
  await expect(verifiedResults(run, key)).resolves.toMatchObject({ jobId, files })
  await expect(verifiedResults(run, { ...key, template: [] })).rejects.toThrow()
  await expect(verifiedResults(run, { ...key, inputs: [] })).rejects.toThrow()
  job.settled.overall = 'partial-success'
  await save()
  await expect(verifiedResults(run, key)).rejects.toThrow()
  job.settled.overall = 'succeeded'
  job.request.parameters = { ...product.parameters, brand: 'other' }
  await save()
  await expect(verifiedResults(run, key)).rejects.toThrow()
  job.request.parameters = product.parameters
  await save()
  await writeFile(join(run, 'output', product.code, 'SKU/01.jpg'), 'changed')
  await expect(verifiedResults(run, key)).rejects.toThrow()
})
