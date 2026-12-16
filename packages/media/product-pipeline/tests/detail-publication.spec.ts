import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import sharp from 'sharp'
import { openDetailPublication } from '../src/detail-publication.ts'
import type { DetailPublication } from '../src/detail-publication.ts'
import { ProductPipelineStateFailure } from '../src/job-state-error.ts'

let root: string | undefined
afterEach(async () => { if (root !== undefined) await rm(root, { recursive: true, force: true }) })

async function setup() {
  root = await mkdtemp(join(tmpdir(), 'dsh-detail-recovery-'))
  return { destination: root, workflowId: 'hat-closeup-v1', fingerprint: 'source-and-template', baseName: 'cap', slots: ['01', '02'] }
}

async function pageImage(slot: string, extension: '.jpg' | '.png' = '.jpg'): Promise<Buffer> {
  const image = sharp({
    create: { width: 200, height: 160, channels: 3, background: slot === '01' ? '#808080' : '#404040' },
  })
  return extension === '.png' ? await image.png().toBuffer() : await image.jpeg({ quality: 95 }).toBuffer()
}

async function save(state: DetailPublication, slot: string, bytes?: Buffer) {
  const image = bytes ?? await pageImage(slot)
  await writeFile(join(state.root, 'images', `cap_${slot}.jpg`), image)
  const record = { slot, attempts: 1, qa: 'passed', sha256: createHash('sha256').update(image).digest('hex') }
  await state.save(record)
  return record
}

it.each([undefined, false])('requires a published set for an initial targeted run unless review is enabled (%s)', async (allowInitialPartial) => {
  const input = await setup()
  await expect(openDetailPublication({ ...input, onlySlots: ['01'],
    ...(allowInitialPartial === undefined ? {} : { allowInitialPartial }),
  })).rejects.toThrow('no matching published template')
  await expect(readFile(join(input.destination, '.dsh-images', input.workflowId, 'identity.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps an initial review page pending until every page has actually been generated', async () => {
  const input = await setup()
  await mkdir(join(input.destination, 'images'))
  await writeFile(join(input.destination, 'images', 'previous.jpg'), 'previous visible output')
  const first = await openDetailPublication({ ...input, onlySlots: ['01'], allowInitialPartial: true })
  expect(first.completed).toEqual([])
  expect(await readdir(join(first.root, 'images'))).toEqual([])
  expect(JSON.parse(await readFile(join(first.root, 'identity.json'), 'utf8'))).toEqual({
    workflowId: input.workflowId, fingerprint: input.fingerprint,
  })
  await expect(readFile(join(first.root, '02.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  const one = await save(first, '01')
  expect(await first.publish([one])).toBe(false)
  expect(await readdir(join(input.destination, 'images'))).toEqual(['previous.jpg'])
  expect(await readFile(join(input.destination, 'images', 'previous.jpg'), 'utf8')).toBe('previous visible output')
  await expect(readFile(join(input.destination, 'images', '.dsh-template.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  const resumed = await openDetailPublication({ ...input, onlySlots: ['02'] })
  expect(resumed.completed).toEqual([one])
  const two = await save(resumed, '02')
  expect(await resumed.publish([...resumed.completed, two])).toBe(true)
  expect((await readdir(join(input.destination, 'images'))).sort()).toEqual(['.dsh-template.json', 'cap_01.jpg', 'cap_02.jpg'])
  expect(JSON.parse(await readFile(join(input.destination, 'images', '.dsh-template.json'), 'utf8'))).toMatchObject({
    workflowId: input.workflowId, fingerprint: input.fingerprint, records: [{ slot: '01' }, { slot: '02' }],
  })
  await expect(readFile(join(resumed.root, 'identity.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it.each([
  '{',
  JSON.stringify({}),
  JSON.stringify({ workflowId: 'another-template', fingerprint: 'source-and-template' }),
  JSON.stringify({ workflowId: 'hat-closeup-v1', fingerprint: 'changed-source' }),
])('refuses invalid published metadata even for an initial review (%s)', async (metadata) => {
  const input = await setup()
  await mkdir(join(input.destination, 'images'))
  await writeFile(join(input.destination, 'images', '.dsh-template.json'), metadata)
  await expect(openDetailPublication({ ...input, onlySlots: ['01'], allowInitialPartial: true })).rejects.toThrow()
  expect(await readFile(join(input.destination, 'images', '.dsh-template.json'), 'utf8')).toBe(metadata)
  await expect(readFile(join(input.destination, '.dsh-images', input.workflowId, 'identity.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('requires real retained images when published metadata exists during review', async () => {
  const input = await setup()
  await mkdir(join(input.destination, 'images'))
  await writeFile(join(input.destination, 'images', '.dsh-template.json'), JSON.stringify({
    workflowId: input.workflowId, fingerprint: input.fingerprint,
  }))
  await expect(openDetailPublication({ ...input, onlySlots: ['01'], allowInitialPartial: true })).rejects.toMatchObject({ code: 'ENOENT' })
})

it('refuses a changed pending review source without discarding its completed page', async () => {
  const input = await setup()
  const first = await openDetailPublication({ ...input, onlySlots: ['01'], allowInitialPartial: true })
  const one = await save(first, '01')
  await expect(openDetailPublication({ ...input, fingerprint: 'changed-source', onlySlots: ['02'], allowInitialPartial: true })).rejects.toThrow('sources or template changed')
  expect((await openDetailPublication(input)).completed).toEqual([one])
})

it('reports a blocked recovery record as a fatal state failure and retains every image', async () => {
  const input = await setup()
  await mkdir(join(input.destination, 'images'))
  await writeFile(join(input.destination, 'images', 'previous.jpg'), 'previous output')
  const state = await openDetailPublication(input)
  const two = await save(state, '02')
  const keptPage = await readFile(join(state.root, 'images', 'cap_02.jpg'))
  const previousRecord = await readFile(join(state.root, '02.json'))
  const bytes = Buffer.from('new paid photograph')
  await writeFile(join(state.root, 'images', 'cap_01.jpg'), bytes)
  const record = { slot: '01', attempts: 1, qa: 'passed', sha256: createHash('sha256').update(bytes).digest('hex') }
  const blocked = join(state.root, '01.json')
  await mkdir(blocked)
  await writeFile(join(blocked, 'keep'), 'directory blocks atomic replacement')
  let failure: unknown
  try { await state.save(record) } catch (error) { failure = error }
  expect(failure).toBeInstanceOf(ProductPipelineStateFailure)
  if (!(failure instanceof ProductPipelineStateFailure)) throw new Error('expected durable save failure')
  expect(failure.code).toBe('job-state-outcome-unknown')
  expect(failure.operation).toContain('01')
  expect(failure.cause).toBeInstanceOf(Error)
  expect(await readFile(join(state.root, 'images', 'cap_01.jpg'))).toEqual(bytes)
  expect(await readFile(join(state.root, 'images', 'cap_02.jpg'))).toEqual(keptPage)
  expect(await readFile(join(state.root, '02.json'))).toEqual(previousRecord)
  expect(await readFile(join(input.destination, 'images', 'previous.jpg'), 'utf8')).toBe('previous output')
  await rm(blocked, { recursive: true })
  expect((await openDetailPublication(input)).completed).toEqual([two])
  await state.save(record)
  expect((await openDetailPublication(input)).completed).toEqual([record, two])
})

it('retains the previous set until all pages are ready and removes obsolete filenames on publication', async () => {
  const input = await setup()
  await mkdir(join(input.destination, 'images'))
  await writeFile(join(input.destination, 'images', 'old_11.jpg'), 'old')
  const first = await openDetailPublication(input)
  const one = await save(first, '01')
  expect(await first.publish([one])).toBe(false)
  expect(await readFile(join(input.destination, 'images', 'old_11.jpg'), 'utf8')).toBe('old')
  const resumed = await openDetailPublication({ ...input, onlySlots: ['02'] })
  expect(resumed.completed).toEqual([one])
  const two = await save(resumed, '02')
  expect(await resumed.publish([...resumed.completed, two])).toBe(true)
  expect((await readdir(join(input.destination, 'images'))).sort()).toEqual(['.dsh-template.json', 'cap_01.jpg', 'cap_02.jpg'])
  await expect(readFile(join(resumed.root, 'identity.json'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps recovery pages for two workflow ids separate', async () => {
  const input = await setup()
  const original = await openDetailPublication({ ...input, workflowId: 'workflow-a' })
  await save(original, '01')
  const fresh = await openDetailPublication({ ...input, workflowId: 'workflow-b' })
  expect(fresh.root).not.toBe(original.root)
  expect(fresh.completed).toEqual([])
  const resumed = await openDetailPublication({ ...input, workflowId: 'workflow-a' })
  expect(resumed.completed.map(record => record.slot)).toEqual(['01'])
})

it('allows same-template published retries and refuses another template or changed sources', async () => {
  const input = await setup()
  const initial = await openDetailPublication(input)
  await initial.publish([await save(initial, '01'), await save(initial, '02')])
  await expect(openDetailPublication({ ...input, workflowId: 'hat-lookbook-v1', onlySlots: ['01'] })).rejects.toThrow('differs')
  const retry = await openDetailPublication({ ...input, onlySlots: ['01'] })
  expect(retry.completed.map(record => record.slot)).toEqual(['02'])
  await expect(openDetailPublication({ ...input, fingerprint: 'changed', onlySlots: ['01'] })).rejects.toThrow('changed')
})

it('treats changed JPEG bytes as incomplete instead of retaining corrupted paid output', async () => {
  const input = await setup()
  const first = await openDetailPublication(input)
  await save(first, '01')
  await writeFile(join(first.root, 'images', 'cap_01.jpg'), 'damaged')
  expect((await openDetailPublication(input)).completed).toEqual([])
})

it('durably invalidates dependent portraits when their person reference is damaged', async () => {
  const input = { ...await setup(), identitySources: { '02': '01' } }
  const first = await openDetailPublication(input)
  await save(first, '01')
  await save(first, '02')
  await writeFile(join(first.root, 'images', 'cap_01.jpg'), 'damaged')
  const resumed = await openDetailPublication(input)
  expect(resumed.completed).toEqual([])
  await save(resumed, '01', Buffer.from('new person'))
  expect((await openDetailPublication(input)).completed.map(record => record.slot)).toEqual(['01'])
})

it('retains completed images when the destination volume cannot publish', async () => {
  const input = await setup()
  const first = await openDetailPublication(input)
  const records = [await save(first, '01'), await save(first, '02')]
  // An unavailable source fails publication before the previous set is replaced.
  const file = join(first.root, 'images', 'cap_02.jpg')
  const kept = await readFile(file)
  await rm(file)
  await expect(first.publish(records)).rejects.toThrow()
  await writeFile(file, kept)
  const recovered = await openDetailPublication(input)
  expect(recovered.completed).toEqual(records)
  // A failed publish removes its scratch. A leftover file there must not ride into the destination.
  await mkdir(join(first.root, 'publish'), { recursive: true })
  await writeFile(join(first.root, 'publish', 'obsolete.jpg'), 'stale')
  expect(await recovered.publish(records)).toBe(true)
  expect(await readdir(join(input.destination, 'images'))).not.toContain('obsolete.jpg')
})

it('recovers and publishes lossless managed pages by their PNG filenames', async () => {
  const input = { ...await setup(), extension: '.png' as const }
  const publication = await openDetailPublication(input)
  const bytes = await pageImage('01', '.png')
  await writeFile(join(publication.root, 'images', 'cap_01.png'), bytes)
  const record = { slot: '01', attempts: 1, qa: 'passed', sha256: createHash('sha256').update(bytes).digest('hex') }
  await publication.save(record)
  expect((await openDetailPublication(input)).completed).toEqual([record])
  await writeFile(join(publication.root, 'images', 'cap_02.png'), bytes)
  const second = { ...record, slot: '02' }
  await publication.save(second)
  expect(await publication.publish([record, second])).toBe(true)
  expect((await readdir(join(input.destination, 'images'))).sort()).toEqual(['.dsh-template.json', 'cap_01.png', 'cap_02.png'])
})

it('keeps an already marked page and its original colour and attempt count during a single-page redo', async () => {
  const input = await setup()
  const initial = await openDetailPublication(input)
  const one = { ...await save(initial, '01'), colorId: 'cream', attempts: 2 }
  await initial.publish([one, await save(initial, '02')])
  const file = join(input.destination, 'images', 'cap_01.jpg')
  const old = await readFile(file)
  const retry = await openDetailPublication({ ...input, isolatedRoot: join(input.destination, 'private'),
    onlySlots: ['02'], pageColors: { '02': 'black' }, identitySources: { '01': '02' } })
  expect(retry.completed).toMatchObject([{ slot: '01', attempts: 2, colorId: 'cream' }])
  expect(await retry.publish(retry.completed)).toBe(false)
  expect(await readFile(file)).toEqual(old)
  expect(await retry.publish([...retry.completed, { ...await save(retry, '02'), colorId: 'black' }])).toBe(true)
  expect(await readFile(file)).toEqual(old)
  const next = await openDetailPublication({ ...input, onlySlots: ['01'] })
  expect(next.completed).toMatchObject([{ slot: '02', colorId: 'black' }])
})
