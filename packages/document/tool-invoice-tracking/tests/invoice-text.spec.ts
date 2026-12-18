import { expect, it } from 'vitest'
import { draft, reconcile, register, type Book } from '../src/book.ts'
import { checkInvoice, invoiceHeader } from '../src/invoice-text.ts'

const number = '00001234567890123456'
const model = { payer: '甲方商贸公司', payee: '乙方公司', date: '2026-10-01', amount: '12.34', invoiceType: '普通发票', number }
const pieces = [
  { x: 310, y: 400, text: '发票号码：' }, { x: 380, y: 400, text: number.slice(0, 10) },
  { x: 450, y: 400, text: number.slice(10) },
  { x: 30, y: 343, text: '名称：' }, { x: 80, y: 344, text: '甲方商贸公司' },
  { x: 320, y: 343, text: '名称：' }, { x: 365, y: 343, text: '乙方公司' },
  { x: 30, y: 310, text: '纳税人识别号：123456789012345678' },
]

it('reads the labelled number as text before duplicate detection, preserving leading zeroes', () => {
  const header = invoiceHeader([...pieces].reverse())
  const checked = checkInvoice({ ...model, number: number.slice(1) }, header)
  expect(checked.fields).toEqual(model)
  expect(checked.corrected).toEqual(['number'])
  const book: Book = { revision: 0, rows: [], links: [] }
  register(book, draft('invoice', model, ['a']))
  expect(register(book, draft('invoice', checked.fields, ['b'])).result).toBe('已补充原件')
})

it('prevents two copies of the same misread name from matching and never rewrites the receipt', () => {
  const wrong = { ...model, payer: '甲方商茂公司' }
  const checked = checkInvoice(wrong, invoiceHeader(pieces))
  expect(checked.fields.payer).toBe(model.payer)
  const book: Book = { revision: 0, rows: [], links: [] }
  register(book, draft('receipt', wrong, ['r']))
  register(book, draft('invoice', checked.fields, ['i']))
  expect(reconcile(book).automatic).toEqual([])
  expect(book.rows[0]?.payer).toBe(wrong.payer)
})

it('does not use unrelated numbers, conflicting labels or uncertain columns', () => {
  const header = invoiceHeader([...pieces, { x: 25, y: 100, text: '发票号码：87654321' }])
  expect(checkInvoice(model, header).fields.number).toBe('')
  const noNames = invoiceHeader(pieces.slice(0, 3))
  expect(checkInvoice(model, noNames).review).toBe(true)
  expect(checkInvoice({ ...model, number: '1234567890123456789' }).fields.number).toBe('')
  expect(checkInvoice({ ...model, number: '00001234' }).fields.number).toBe('00001234')
})

it('keeps the buyer and seller on their own sides even for incoming payments', () => {
  expect(invoiceHeader(pieces)).toMatchObject({ payer: model.payer, payee: model.payee, number })
  expect(checkInvoice(model, invoiceHeader(pieces)).review).toBe(false)
})
