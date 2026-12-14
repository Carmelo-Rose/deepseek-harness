import { mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { json, project, save, type Item, type Topic } from './release-review/model.ts'
import { attach, choose, decide, refresh, snapshot } from './release-review/review.ts'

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
