import { expect, it } from 'vitest'
import { draft, reconcile, register, type Book } from '../src/book.ts'
import { checkReceipt, receiptLines } from '../src/receipt-text.ts'
import { matchEntries, type MatchEntry } from '../src/matching.ts'

const payer = '测试母婴用品商行'
const fields = { payer: payer + '（个体工商户）', payee: '测试制帽厂' }
const lines = ['付款人户名：' + payer + '（个体工商', '收款人户名：测试制帽厂']
const receipt: MatchEntry = { ...fields, id: 'r', kind: 'receipt', date: '2026-12-01', cents: 100, number: '01', bank: '银行' }
const invoice: MatchEntry = { ...receipt, id: 'i', kind: 'invoice', payer }

it('rechecks a scan with a vertical rule only when two clean readings agree with the submitted name', () => {
  const noisy = ['付款人：测式|母婴用具商行', '收款人：测试制帽厂']
  const clean = ['付款人：' + payer, '收款人：测试制帽厂']
  const input = { payer, payee: fields.payee }
  expect(checkReceipt(input, [noisy, clean])).toMatchObject({ uncertain: ['payer'] })
  expect(checkReceipt(input, [noisy, clean, [clean[0]!]])).toMatchObject({ verified: ['payer', 'payee'], review: false })
  for (const third of [[], noisy, ['付款人：其他商行'], [...clean, clean[0]!]]) {
    expect(checkReceipt(input, [noisy, clean, third])).toMatchObject({ uncertain: ['payer'], verified: ['payee'] })
  }
  expect(checkReceipt(input, [['付款人：其他商行'], clean, clean])).toMatchObject({ uncertain: ['payer'] })
  expect(checkReceipt({ payer: '测试母婴用具商行' }, [noisy, clean, clean])).toMatchObject({ corrected: [], review: true })
})

it('accepts an OCR angle bracket only before the complete business annotation', () => {
  const first = ['付款人：' + fields.payer]
  const second = ['付款人：' + payer + '〈个体工商户）']
  const input = { payer: '测试母婴用具商行（个体工商户）' }
  expect(checkReceipt(input, [first, second])).toMatchObject({ fields: { payer: fields.payer }, corrected: ['payer'], review: true })
  expect(checkReceipt(input, [first, ['付款人：' + payer + '〈其他说明）']])).toMatchObject({ fields: input, corrected: [] })
})

it('compares parenthesis widths without dropping content or changing the source', () => {
  const other = { ...invoice, payer: payer + '(个体工商户)' }
  expect(matchEntries([receipt, other], []).automatic).toHaveLength(1)
  expect(matchEntries([receipt, { ...other, payer: payer + '(分店)' }], []).automatic).toHaveLength(0)
  expect(matchEntries([receipt, other, { ...other, id: 'i2', payer: fields.payer }], []).automatic).toHaveLength(0)
  expect(other.payer).toBe(payer + '(个体工商户)')
})

it('accepts bare role labels only with a delimiter and ignores bank and account rows', () => {
  const rows = ['付款人账号：123456', '付款人开户行：测试开户银行', '付款人：' + payer, '收款人:测试制帽厂']
  expect(checkReceipt({ payer: '测试母婴用具商行', payee: fields.payee }, [rows, rows])).toMatchObject({
    fields: { payer, payee: fields.payee }, verified: ['payee'], corrected: ['payer'], review: true,
  })
})

it('reads separate role, label and value cells only with distinct role anchors', () => {
  const cells = ['10,30,10,收款', '45,20,10,户名', '95,20,10,测试制帽厂',
    '260,30,10,付', '260,45,10,人', '300,20,10,户名', '350,20,10,测试母婴用品商行']
  const result = receiptLines(cells)
  expect(result).toContain('付款人户名：测试母婴用品商行')
  expect(result).toContain('收款人户名：测试制帽厂')
  for (const rows of [cells.slice(1), [...cells, '360,20,10,其他户名'], cells.filter(line => !line.endsWith(',人'))]) {
    expect(receiptLines(rows).some(line => line.includes('人户名：'))).toBe(false)
  }
})

it('repairs a single character only where both labelled readings agree, preserving the supplied suffix', () => {
  const wrong = { payer: '测试母婴用具商行（个体工商户）', payee: '测试制冒厂' }
  expect(checkReceipt(wrong, [lines, lines])).toMatchObject({
    fields, corrected: ['payer', 'payee'], uncertain: ['payer', 'payee'], review: true,
  })
  expect(checkReceipt(wrong, [lines, ['付款人户名：测试母婴用具商行（个体工商', '收款人户名：测试制冒厂']]))
    .toMatchObject({ fields: wrong, corrected: [], review: true })
  expect(checkReceipt(wrong, [lines, [...lines, lines[0]!]])).toMatchObject({ fields: { payer: wrong.payer } })
  expect(checkReceipt({ payer: '测试母婴用具商行' }, [lines, lines])).toMatchObject({ corrected: [] })
  expect(wrong.payee).toBe('测试制冒厂')
})

it('keeps an uncertain receipt out of automatic allocation and exact-number merges', () => {
  const book: Book = { revision: 0, rows: [], links: [] }
  const data = { ...fields, bank: '银行', date: '2026-12-01', amount: '1', number: '01', invoiceType: '普通发票' }
  const row = draft('receipt', data, ['first'])
  row.manual = checkReceipt(fields, [lines, lines]).review
  register(book, row)
  register(book, draft('invoice', data, ['pdf']))
  expect(reconcile(book).automatic).toEqual([])
  expect(row.pendingMatch).toBe(true)
  expect(register(book, draft('receipt', data, ['second'])).state).toBe('duplicate')
  expect(register(book, draft('receipt', data, ['first'])).id).toBe(row.id)
  expect(row.files).toEqual(['first'])
})

it('keeps the independently read full name and flags the obscured continuation', () => {
  expect(checkReceipt(fields, [lines, lines])).toMatchObject({ fields, review: true, uncertain: ['payer'] })
  expect(checkReceipt({ ...fields, payer }, [lines, lines])).toMatchObject({ review: true, uncertain: ['payer'] })
})

it('does not overwrite a conflicting name or infer roles from column order', () => {
  const conflict = ['收款人户名：测试乙厂', '付款人户名：' + fields.payer]
  expect(checkReceipt(fields, [conflict, conflict])).toMatchObject({ fields, review: true, uncertain: ['payee'] })
  expect(checkReceipt(fields, [['户名：测试乙厂'], ['户名：测试乙厂']])).toMatchObject({ fields, review: false, verified: [] })
})

it('verifies labelled names independently and tolerates full-width punctuation', () => {
  const full = ['付款人户名:' + payer + '(个体工商户)', lines[1]!]
  expect(checkReceipt(fields, [full, full])).toMatchObject({ verified: ['payer', 'payee'], review: false })
})

it('offers a suffix-only difference for confirmation without changing the written name', () => {
  expect(matchEntries([receipt, invoice], [])).toEqual({ automatic: [], suggestions: [[{ receiptId: 'r', invoiceId: 'i', cents: 100 }]] })
  expect(receipt.payer).toBe(fields.payer)
  for (const change of [{ payer: '测试母婴用具商行' }, { cents: 99 }, { payee: '另一家厂' }]) {
    expect(matchEntries([receipt, { ...invoice, ...change }], [])).toEqual({ automatic: [], suggestions: [] })
  }
})
