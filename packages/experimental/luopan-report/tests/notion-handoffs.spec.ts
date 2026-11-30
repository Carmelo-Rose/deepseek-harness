/** The handoff tables keep dated buyer selections and preserve 1688 verdicts for review. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { readNotionBuyer, resolveNotionHandoffs, syncNotionHandoffs } from '../src/notion-handoffs.ts'
import { getPickBatch } from '../src/picks-db.ts'

const buyerSource = '11111111-1111-4111-8111-111111111111'
const attachmentUrl = 'https://prod-files-secure.s3.us-west-2.amazonaws.com/buyer.csv?x-signed=true'
const sourcingSource = '22222222-2222-4222-8222-222222222222'
const buyerPage = '33333333-3333-4333-8333-333333333333'
const buyerCorrection = '44444444-4444-4444-8444-444444444444'
const sourcingPage = '55555555-5555-4555-8555-555555555555'
const beforeCutoff = '66666666-6666-4666-8666-666666666666'
const afterBuyerCutoff = '77777777-7777-4777-8777-777777777777'
const start = '2026-11-24'
const sourceDay = '2026-11-29'

function page(id: string, date: string, title: string, kind: string, editedAt = '2026-11-29T10:00:00.000Z') {
  return {
    id, last_edited_time: editedAt,
    properties: {
      文件名: { title: [{ plain_text: title }] }, 日期: { date: { start: date } },
      类型: { select: { name: kind } }, 类目: { select: { name: '围巾' } },
    },
  }
}

function list(results: object[]): Response {
  return Response.json({ results, has_more: false, next_cursor: null })
}

function code(csv: string): Response {
  const split = csv.indexOf(',') + 1
  return list([{ type: 'code', code: { rich_text: [
    { plain_text: csv.slice(0, split) }, { plain_text: csv.slice(split) },
  ] } }])
}

function buyerCsv(title: string): string {
  return '日期,标题,商品页,稳或冲,把握%,凭什么会爆\n' + start + ',' + title + ',https://example.com/p?id=161,稳,70,季节适用\n'
}

it('backfills buyer cards by handoff date and keeps the last valid revision through source failures', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-notion-handoffs-'))
  const resources: { db?: DatabaseSync } = {}
  onTestFinished(() => {
    resources.db?.close()
    rmSync(root, { recursive: true, force: true })
  })
  const dbPath = join(root, 'picks.db')
  const warnings: string[] = []
  const publications: string[] = []
  const blockReads: string[] = []
  const supplierCsv = '状态,标题,商品链接\n入选,针织围巾,https://detail.1688.com/offer/1.html\n差点入选,羊毛围巾,https://detail.1688.com/offer/2.html\n'
  let revision: 'original' | 'fixed' | 'broken' | 'empty' = 'original'
  const request: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.href === attachmentUrl) {
      expect(new Headers(init?.headers).has('Authorization')).toBe(false)
      expect(init?.redirect).toBe('error')
      blockReads.push(buyerPage)
      return new Response(buyerCsv('初稿围巾'))
    }
    expect(url.origin).toBe('https://api.notion.com')
    if (url.pathname.endsWith('/query')) {
      expect(init?.method).toBe('POST')
      const payload: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      const type = url.pathname.includes(sourcingSource) ? '选款' : '押注'
      expect(payload).toEqual({
        filter: { and: [
          { property: '日期', date: { on_or_after: start } },
          ...type === '押注' ? [{ property: '日期', date: { on_or_before: start } }] : [],
          { property: '类型', select: { equals: type } },
        ] },
        page_size: 100,
      })
      if (url.pathname.includes(sourcingSource)) return list([page(sourcingPage, sourceDay, '选款表_1129.csv', '选款')])
      const original = page(buyerPage, start, '押注_1124.csv', '押注')
      const rows: object[] = [
        { ...original, properties: { ...original.properties, 附件: { files: [
          { name: '押注_1124.csv', type: 'file', file: { url: attachmentUrl } },
        ] } } },
        page(beforeCutoff, '2026-11-23', '押注_1123.csv', '押注'),
        page(afterBuyerCutoff, sourceDay, '押注_1129.csv', '押注'),
      ]
      if (revision !== 'original') rows.push(page(buyerCorrection, start, '押注_1124_更正.csv', '押注',
        revision === 'fixed' ? '2026-11-29T11:00:00.000Z' : '2026-11-29T12:00:00.000Z'))
      return list(rows)
    }
    const id = url.pathname.split('/')[3] ?? ''
    blockReads.push(id)
    if (id === sourcingPage) return code(supplierCsv)
    if (id === buyerCorrection) {
      if (revision === 'broken') return new Response(null, { status: 503 })
      return code(revision === 'empty' ? '日期,标题,商品页,稳或冲,把握%,凭什么会爆\n' : buyerCsv('更正围巾'))
    }
    throw new Error('unexpected Notion page')
  }
  const settings = resolveNotionHandoffs({
    tokenFile: 'not-used.txt', buyerDataSource: buyerSource, sourcingDataSource: sourcingSource, buyerThrough: start,
  })
  const run = () => syncNotionHandoffs({
    settings, dbPath, request, token: 'test-token',
    warn: (message) => { warnings.push(message) },
    publish: async ({ batchId }) => { publications.push(batchId) },
  }, new AbortController().signal)

  await run()
  const db = new DatabaseSync(dbPath)
  resources.db = db
  expect(blockReads).toEqual([buyerPage, sourcingPage])
  expect(publications).toHaveLength(1)
  expect(getPickBatch(db, publications[0] ?? '')).toMatchObject({ beijingTime: start + 'T00:00:00+08:00', category: '围巾' })
  expect(readNotionBuyer(db, buyerSource, start, '围巾')).toMatchObject([{ title: '初稿围巾', productUrl: 'https://example.com/p?id=161' }])
  expect(db.prepare('SELECT csv FROM notion_pick_handoff WHERE source_id = ?').get(sourcingSource)?.csv).toBe(supplierCsv)
  expect(readNotionBuyer(db, buyerSource, sourceDay, '围巾')).toBeUndefined()

  revision = 'fixed'
  await run()
  expect(publications).toEqual([publications[0], publications[0]])
  expect(blockReads).toEqual([buyerPage, sourcingPage, buyerCorrection])
  expect(readNotionBuyer(db, buyerSource, start, '围巾')).toMatchObject([{ title: '更正围巾', seq: 20001 }])

  revision = 'broken'
  await run()
  expect(warnings).toEqual([expect.stringContaining('HTTP 503')])
  expect(readNotionBuyer(db, buyerSource, start, '围巾')).toMatchObject([{ title: '更正围巾' }])

  revision = 'empty'
  await run()
  expect(readNotionBuyer(db, buyerSource, start, '围巾')).toEqual([])
  expect(publications).toHaveLength(3)
})
