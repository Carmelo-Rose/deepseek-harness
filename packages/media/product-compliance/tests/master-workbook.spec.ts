import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { readMasterWorkbook, type MasterWorkbookLimits } from '../src/master-workbook.ts'

const limits: MasterWorkbookLimits = { maxEntries: 40, maxXmlBytes: 100_000, maxRows: 100, maxSharedStrings: 100, maxCellCharacters: 1000 }
const start = (): AbortSignal => AbortSignal.timeout(10_000)
const cell = (ref: string, value: string): string => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
const header = `<row r="1">${cell('B1', '运营可以上架')}${cell('C1', '名创货号')}${cell('E1', '聚水潭名称')}${cell('F1', '成分')}${cell('J1', '尺寸（不含须）')}</row>`
const first = `<row r="2"><c r="B2" t="s"><v>0</v></c><c r="C2"><v>12345678</v></c>${cell('E2', '围巾')}${cell('F2', '100%聚酯纤维')}${cell('J2', '180cm*50cm')}</row>`
const second = `<row r="3"><c r="B3" t="s"/>${cell('C3', 'MINISO-001234')}${cell('E3', '帽子')}${cell('F3', '/')}${cell('J3', '55-60')}</row>`

function workbook(sheet = `${header}${first}${second}`, bookName = '2026秋冬款'): Uint8Array {
  return zipSync({
    'xl/workbook.xml': strToU8(`<workbook xmlns:r="urn:r"><sheets><sheet name="${bookName}" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Type="urn/worksheet" Target="worksheets/sheet2.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>☑</t></si><si><t>☐</t></si></sst>'),
    'xl/worksheets/sheet2.xml': strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
    'xl/drawings/media/big.bin': new Uint8Array(200_000),
  })
}

async function withWorkbook<T>(bytes: Uint8Array, test: (path: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-master-workbook-'))
  try {
    const path = join(dir, 'reference.xlsx')
    await writeFile(path, bytes)
    return await test(path)
  } finally { await rm(dir, { recursive: true, force: true }) }
}

describe('authoritative workbook intake', () => {
  it('reads selected rows without loading large media, preserving code and approval', async () => {
    await withWorkbook(workbook(), async (path) => {
      const result = await readMasterWorkbook(path, '2026秋冬款', limits, start())
      expect(result.rows).toEqual([
        { row: 2, code: '12345678', name: '围巾', composition: '100%聚酯纤维', size: '180cm*50cm', approval: 'checked' },
        { row: 3, code: 'MINISO-001234', name: '帽子', composition: '/', size: '55-60', approval: 'unknown' },
      ])
      expect(result.size).toBeGreaterThan(0)
      expect(result.mtimeMs).toBeGreaterThan(0)
    })
  })

  it('reads only the requested worksheet name', async () => {
    await withWorkbook(workbook(), async (path) => {
      await expect(readMasterWorkbook(path, '2027春夏款', limits, start())).rejects.toThrow('缺少指定工作表')
    })
  })

  it('refuses a missing required header', async () => {
    await withWorkbook(workbook(header.replace('名创货号', '货号') + first), async (path) => {
      await expect(readMasterWorkbook(path, '2026秋冬款', limits, start())).rejects.toThrow('名创货号')
    })
  })

  it('refuses formula values instead of treating cached values as authoritative', async () => {
    const row = first.replace('<v>12345678</v>', '<f>12345678</f><v>12345678</v>')
    await withWorkbook(workbook(header + row), async (path) => {
      await expect(readMasterWorkbook(path, '2026秋冬款', limits, start())).rejects.toThrow('含公式')
    })
  })

  it('preserves duplicate codes and unrecognized checkboxes for the caller to review', async () => {
    const duplicate = `<row r="4">${cell('B4', 'x')}${cell('C4', '12345678')}</row>`
    await withWorkbook(workbook(header + first + duplicate), async (path) => {
      const result = await readMasterWorkbook(path, '2026秋冬款', limits, start())
      expect(result.rows.map(row => [row.code, row.approval])).toEqual([['12345678', 'checked'], ['12345678', 'unknown']])
    })
  })

  it('enforces entry, XML, row, string and shared-string budgets', async () => {
    await withWorkbook(workbook(), async (path) => {
      for (const patch of [{ maxEntries: 1 }, { maxXmlBytes: 10 }, { maxRows: 1 }, { maxCellCharacters: 1 }, { maxSharedStrings: 1 }]) {
        await expect(readMasterWorkbook(path, '2026秋冬款', { ...limits, ...patch }, start())).rejects.toThrow('超限')
      }
    })
  })

  it('propagates caller cancellation', async () => {
    await withWorkbook(workbook(), async (path) => {
      const controller = new AbortController()
      controller.abort(new Error('cancelled'))
      await expect(readMasterWorkbook(path, '2026秋冬款', limits, controller.signal)).rejects.toThrow('cancelled')
    })
  })
})
