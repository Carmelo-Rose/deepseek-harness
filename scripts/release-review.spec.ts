import { mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { json, project, save, type Item, type Topic } from './release-review/model.ts'
import { attach, choose, decide, refresh, snapshot } from './release-review/review.ts'
import { confirmedTake, edition, ready } from './release-review/bc-ready.ts'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  onTestFinished(() => { rmSync(dir, { recursive: true, force: true }) })
  const p = project.parse({ date: '2026-12-14', base: 'a'.repeat(40), candidate: 'b'.repeat(40),
    layout: 'dialog', selected: false, items: [], log: [] })
  const topics: Topic[] = ['a', 'b', 'c'].map(id => ({ id, commit: p.candidate, title: id, access: 'Web',
    steps: ['open'], paid: false, mode: 'draft', recipe: 'manual', reason: 'new', entry: 'open', estimate: '10s' }))
  function take(id: string) {
    const folder = join(dir, id)
    const media = join(folder, 'release-media', p.date, id)
    mkdirSync(media, { recursive: true })
    const page = { id, title: { zh: id }, summary: { zh: 'summary' }, video: 'demo.mp4', poster: 'cover.jpg',
      action: { kind: 'example', templateId: 'cap', imageUrl: 'sample.jpg', parameters: { code: 'cap' } } }
    const entry = join(folder, 'announcement.json')
    const write = () => { save(entry, { date: p.date, mode: p.layout, pages: [page] }) }
    write()
    writeFileSync(join(media, page.video), '0000ftypdemo')
    for (const name of ['cover.jpg', 'sample.jpg']) writeFileSync(join(media, name), Buffer.from([255, 216, 255, 0]))
    writeFileSync(join(media, 'raw.mp4'), 'private')
    return { folder, media, page, write }
  }
  const preview = (row: Item) => {
    const { current } = refresh(p, row)
    if (!current) throw Error('Missing fixture')
    row.preview = current.digest
    return current.digest
  }
  return { p, topics, dir, take, preview }
}

function studioFixture() {
  const { p, topics, take } = fixture()
  choose(p, topics, ['a'])
  const row = p.items[0]!
  const clip = take('a')
  attach(p, row, clip.folder)
  const key = 'studio-test'
  const approved = confirmedTake(p, key, 'a', row.identity!)
  const draft = edition.parse({
    date: key, candidate: p.candidate, base: p.base, layout: p.layout, revision: 1,
    items: [{ ...approved.feature, digest: 'd'.repeat(64), decision: null }],
  })
  const decision = { verdict: 'approve', digest: draft.items[0]!.digest, at: 'now', comment: '' }
  const saved = edition.parse({ ...draft, revision: 2, items: [{ ...draft.items[0], decision }] })
  return { p, row, key, clip, approved, draft, saved }
}

it('only accepts a confirmed, unchanged take for a studio batch', () => {
  const { p, key, row, clip } = studioFixture()
  expect(() => confirmedTake(p, p.date, 'a', row.identity!)).toThrow(/制作批次/)
  expect(() => confirmedTake(p, key, 'a', 'c'.repeat(64))).toThrow(/摘要/)
  clip.page.summary.zh = 'changed'
  clip.write()
  expect(() => confirmedTake(p, key, 'a', row.identity!)).toThrow(/摘要/)
})

it('uploads just the reviewed assets, records the BC digest and reads the decision back', async () => {
  const { approved, draft, saved } = studioFixture()
  const uploads: string[] = []
  const calls: string[] = []
  const result = await ready(approved, { versions: [], shipped: [] }, async (path, method, body) => {
    calls.push((method ?? 'GET') + ' ' + path)
    if (method === 'PUT') {
      expect(body).toMatchObject({ revision: 0, items: [approved.feature] })
      return Response.json(draft)
    }
    if (method === 'POST') {
      expect(body).toMatchObject({ revision: 1, digest: draft.items[0]!.digest, verdict: 'approve' })
      return Response.json(saved)
    }
    return Response.json({ versions: [saved], shipped: [] })
  }, async (name) => {
    uploads.push(name)
    return approved.snapshot.files[name]!
  })
  expect(result.state).toBe('ready')
  expect(uploads.sort()).toEqual(['cover.jpg', 'demo.mp4', 'sample.jpg'])
  expect(calls).toEqual(['PUT announcements/studio-test', 'POST announcements/studio-test/decisions/a', 'GET announcements'])
})

it('never overwrites a conflicting take or re-approves ready or shipped media', async () => {
  const { approved, draft, saved } = studioFixture()
  const unexpected = async (): Promise<never> => { throw Error('Unexpected write') }
  const data = { versions: [saved], shipped: [] }
  expect((await ready(approved, data, unexpected, unexpected)).state).toBe('already-ready')
  const shipped = [{ digests: { a: saved.items[0]!.digest } }]
  expect((await ready(approved, { ...data, shipped }, unexpected, unexpected)).state).toBe('already-shipped')
  draft.items[0]!.summary = 'edited in BC'
  await expect(ready(approved, { ...data, versions: [draft] }, unexpected, unexpected)).rejects.toThrow(/未覆盖/)
})

it('retains only the ordered selection, resumes the same decisions, and excludes all private material', () => {
  const { p, topics, dir, take, preview } = fixture()
  expect(() => snapshot(p, dir, 'export')).toThrow()
  choose(p, topics, ['b', 'a'])
  expect(p.items.map(row => row.topic.id)).toEqual(['b', 'a'])
  for (const row of p.items) attach(p, row, take(row.topic.id).folder)
  const [first, second] = p.items
  expect(snapshot(p, dir, 'preview').manifest.map(entry => entry.id)).toEqual(['b', 'a'])
  decide(p, first!, 'approve', preview(first!), '')
  decide(p, second!, 'rework', preview(second!), '慢一点')
  const state = join(dir, 'project.json')
  save(state, p)
  const restored = project.parse(json(state))
  const result = snapshot(restored, dir, 'export')
  expect(result.entries[0]?.pages.map(page => page.id)).toEqual(['b'])
  expect(readdirSync(join(result.output, 'release-media', p.date, 'b')).sort()).toEqual(['cover.jpg', 'demo.mp4', 'sample.jpg'])
  expect(result.omitted).toEqual(['a'])
  choose(restored, topics, [])
  expect(snapshot(restored, dir, 'export').entries).toEqual([])
})

it.each(['demo.mp4', 'cover.jpg', 'sample.jpg', 'copy', 'action', 'missing'])('invalidates only the edited item on %s', (change) => {
  const { p, topics, dir, take, preview } = fixture()
  choose(p, topics, ['a', 'b'])
  const changed = take('a')
  const row = p.items[0]!
  attach(p, row, changed.folder)
  attach(p, p.items[1]!, take('b').folder)
  for (const item of p.items) decide(p, item, 'approve', preview(item), '')
  const old = row.identity!
  if (change === 'copy') changed.page.summary.zh = 'replacement'
  else if (change === 'action') changed.page.action.parameters.code = 'other'
  else if (change === 'missing') unlinkSync(join(changed.media, 'cover.jpg'))
  else writeFileSync(join(changed.media, change), 'replaced', { flag: 'a' })
  changed.write()
  expect(() => { decide(p, row, 'approve', old, '') }).toThrow()
  expect(snapshot(p, dir, 'export').manifest.map(entry => entry.id)).toEqual(['b'])
  expect(row.state).toBe('pending')
})

it('refuses inaccessible topics, unsafe paths, approvals without a preview and interrupted work', () => {
  const { p, topics, dir, take } = fixture()
  expect(() => { choose(p, [{ ...topics[0]!, access: '' }], ['a']) }).toThrow()
  choose(p, topics, ['a'])
  const row = p.items[0]!, current = take('a')
  current.page.video = '../raw.mp4'
  current.write()
  expect(() => { attach(p, row, current.folder) }).toThrow()
  current.page.video = 'demo.mp4'
  current.write()
  attach(p, row, current.folder)
  expect(() => { decide(p, row, 'approve', row.identity!, '') }).toThrow()
  row.state = 'recording'
  expect(() => { decide(p, row, 'skip', 'none', '') }).toThrow()
  expect(snapshot(p, dir, 'export').entries).toEqual([])
})
