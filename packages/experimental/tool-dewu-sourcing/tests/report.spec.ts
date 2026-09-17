/**
 * Direct unit coverage for durable report helpers: slug sanitization, state
 * read edge cases, empty qualified.txt, and tallying.
 */

import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  readSourcingRows,
  resolveReportDir,
  sourcingRunSlug,
  tallySourcing,
  writeSourcingReport,
} from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

let root: string

afterEach(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
})

describe('sourcingRunSlug', () => {
  it('sanitizes category labels and falls back to the digest alone', () => {
    expect(sourcingRunSlug('https://a', '帽子/头巾')).toMatch(/^帽子-头巾-[0-9a-f]{8}$/)
    expect(sourcingRunSlug('https://a', '!!!')).toMatch(/^[0-9a-f]{8}$/)
    expect(sourcingRunSlug('https://a', '')).toMatch(/^[0-9a-f]{8}$/)
    expect(sourcingRunSlug('https://a', '帽子')).not.toBe(sourcingRunSlug('https://b', '帽子'))
  })
})

describe('readSourcingRows / writeSourcingReport', () => {
  it('returns [] for a missing state file and rewrites an empty qualified.txt', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-sourcing-report-unit-'))
    const dir = resolveReportDir(root, 'https://sale.1688.com/x', '空')
    expect(await readSourcingRows(dir)).toEqual([])
    await writeSourcingReport(dir, {
      sourceUrl: 'https://sale.1688.com/x',
      category: '空',
      rows: [{
        offerId: '1',
        title: '命中款',
        productUrl: 'https://detail.1688.com/offer/1.html',
        status: 'matched',
        matchRank: 2,
        matchTitle: '得物同款',
        note: 'ok',
      }],
    })
    expect(await import('node:fs/promises').then(fs => fs.readFile(join(dir, 'qualified.txt'), 'utf8'))).toBe('')
  })

  it('drops malformed state entries and tolerates missing optional fields', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-sourcing-report-unit-'))
    const dir = join(root, 'run')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'state.json'), JSON.stringify({
      rows: [
        null,
        'x',
        { offerId: '', status: 'qualified' },
        { offerId: '1', status: 'weird' },
        { offerId: '2', status: 'qualified' },
        {
          offerId: '3',
          status: 'matched',
          title: 't',
          productUrl: 'u',
          imageFile: 'images/3.jpg',
          matchRank: 1,
          matchTitle: 'm',
          dewuScreenshot: 'dewu/3.png',
          note: 'n',
        },
      ],
    }))
    expect(await readSourcingRows(dir)).toEqual([
      { offerId: '2', status: 'qualified', title: '', productUrl: '' },
      {
        offerId: '3',
        status: 'matched',
        title: 't',
        productUrl: 'u',
        imageFile: 'images/3.jpg',
        matchRank: 1,
        matchTitle: 'm',
        dewuScreenshot: 'dewu/3.png',
        note: 'n',
      },
    ])
  })

  it('returns [] for a non-object state body or a missing rows array', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-sourcing-report-unit-'))
    const dir = join(root, 'run')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'state.json'), 'null')
    expect(await readSourcingRows(dir)).toEqual([])
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ sourceUrl: 'x' }))
    expect(await readSourcingRows(dir)).toEqual([])
  })

  it('rethrows non-ENOENT read failures', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-sourcing-report-unit-'))
    const dir = join(root, 'blocked')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'state.json'), '{}')
    chmodSync(join(dir, 'state.json'), 0)
    await expect(readSourcingRows(dir)).rejects.toThrow()
    chmodSync(join(dir, 'state.json'), 0o644)
  })
})

describe('tallySourcing', () => {
  it('counts each status', () => {
    expect(tallySourcing([
      { offerId: '1', title: '', productUrl: '', status: 'qualified' },
      { offerId: '2', title: '', productUrl: '', status: 'matched' },
      { offerId: '3', title: '', productUrl: '', status: 'failed' },
      { offerId: '4', title: '', productUrl: '', status: 'qualified' },
    ])).toEqual({ qualified: 2, matched: 1, failed: 1, total: 4 })
  })
})
