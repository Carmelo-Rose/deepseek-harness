import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { openDetailPublication } from '../src/detail-publication.ts'
import type { DetailPublication } from '../src/detail-publication.ts'

let root: string | undefined
afterEach(async () => { if (root !== undefined) await rm(root, { recursive: true, force: true }) })

async function setup() {
  root = await mkdtemp(join(tmpdir(), 'dsh-detail-recovery-'))
  return { destination: root, workflowId: 'hat-closeup-v1', fingerprint: 'source-and-template', baseName: 'cap', slots: ['01', '02'] }
}

async function save(state: DetailPublication, slot: string, bytes = Buffer.from(slot)) {
  await writeFile(join(state.root, 'images', `cap_${slot}.jpg`), bytes)
  const record = { slot, attempts: 1, qa: 'passed', sha256: createHash('sha256').update(bytes).digest('hex') }
  await state.save(record)
  return record
}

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

it('keeps original-model and new-model scarf recovery pages separate', async () => {
  const input = await setup()
  const original = await openDetailPublication({ ...input, workflowId: 'scarf-original-v1' })
  await save(original, '01')
  const fresh = await openDetailPublication({ ...input, workflowId: 'scarf-new-model-v1' })
  expect(fresh.root).not.toBe(original.root)
  expect(fresh.completed).toEqual([])
  const resumed = await openDetailPublication({ ...input, workflowId: 'scarf-original-v1' })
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
  await rm(file)
  await expect(first.publish(records)).rejects.toThrow()
  await writeFile(file, Buffer.from('02'))
  const recovered = await openDetailPublication(input)
  expect(recovered.completed).toEqual(records)
  await writeFile(join(first.root, 'publish', 'obsolete.jpg'), 'stale')
  expect(await recovered.publish(records)).toBe(true)
  expect(await readdir(join(input.destination, 'images'))).not.toContain('obsolete.jpg')
})

it('recovers and publishes lossless managed pages by their PNG filenames', async () => {
  const input = { ...await setup(), extension: '.png' as const }
  const publication = await openDetailPublication(input)
  const bytes = Buffer.from('png-page-fixture')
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
