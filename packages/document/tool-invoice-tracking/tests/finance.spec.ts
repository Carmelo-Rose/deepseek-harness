import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { allocate, correct, draft, FinanceError, reconcile, register, type Fields } from '../src/book.ts'
import { access, changeBook, loadOriginal, original, readBook, saveOriginal, scopeOf } from '../src/store.ts'

let root: string
const fields: Fields = {
  payer: '甲公司', payee: '乙公司', date: '2026-12-01', amount: '100.00',
  number: '0001', bank: '银行', note: '付款', invoiceType: '普通发票',
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-finance-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function asActor<T>(actor: string, run: (db: DatabaseSync) => T): Promise<T> {
  return access({ root, actor }, run)
}

describe('shared finance book', () => {
  it('shares records and verified originals across accounts while retaining the actor in history', async () => {
    const file = original(Buffer.from('%PDF-1.7\nreceipt'))
    const first = await asActor('account-a', db => changeBook(db, 'account-a', 'register', (book) => {
      saveOriginal(db, file)
      return register(book, draft('receipt', fields, [file.id]))
    }))
    const secondFile = original(Buffer.from('%PDF-1.7\nsecond scan'))
    const second = await asActor('account-b', db => changeBook(db, 'account-b', 'register', (book) => {
      saveOriginal(db, secondFile)
      return register(book, draft('receipt', fields, [secondFile.id]))
    }))
    expect(second).toMatchObject({ id: first.id, result: '已补充原件' })
    await asActor('account-a', (db) => {
      const book = readBook(db)
      expect(book.rows).toHaveLength(1)
      expect(book.rows[0]!.files).toEqual([file.id, secondFile.id])
      expect(Buffer.from(loadOriginal(db, secondFile.id).data)).toEqual(Buffer.from(secondFile.data))
      expect(db.prepare('SELECT actor FROM history ORDER BY rev').all().map(row => row.actor))
        .toEqual(['account-a', 'account-b'])
    })
  })

  it('keeps conflicting numbers for review and supports explicit merge and distinct decisions', async () => {
    const ids = await asActor('a', db => changeBook(db, 'a', 'register', (book) => {
      const first = register(book, draft('invoice', fields, ['original-1']))
      const conflict = register(book, draft('invoice', { ...fields, amount: '200.00' }, ['original-2']))
      const another = register(book, draft('invoice', { ...fields, amount: '300.00' }, ['original-3']))
      return [first.id, conflict.id, another.id] as const
    }))
    await asActor('b', (db) =>{  changeBook(db, 'b', 'review', (book) => {
      expect(book.rows[1]).toMatchObject({ state: 'duplicate', suspects: [ids[0]] })
      correct(book, ids[1], { action: 'merge', other: ids[0] })
      correct(book, ids[2], { action: 'distinct' })
    }) })
    await asActor('a', (db) => {
      const book = readBook(db)
      expect(book.rows.map(row => row.state)).toEqual(['active', 'merged', 'active'])
      expect(book.rows[0]!.files).toEqual(['original-1', 'original-2'])
    })
  })

  it('records matching, undo, correction and void without recreating an undone match', async () => {
    const ids = await asActor('a', db => changeBook(db, 'a', 'register', (book) => {
      const receipt = register(book, draft('receipt', fields, []))
      const invoice = register(book, draft('invoice', fields, []))
      expect(reconcile(book).automatic).toHaveLength(1)
      return { receipt: receipt.id, invoice: invoice.id }
    }))
    await asActor('b', (db) =>{  changeBook(db, 'b', 'unlink', (book) => {
      correct(book, ids.receipt, { action: 'unlink', other: ids.invoice })
      expect(reconcile(book).automatic).toEqual([])
    }) })
    await asActor('a', (db) =>{  changeBook(db, 'a', 'edit', (book) => {
      correct(book, ids.receipt, { action: 'edit', fields: { amount: '80.00' } })
      allocate(book, [{ receiptId: ids.receipt, invoiceId: ids.invoice, cents: 8000 }])
    }) })
    await asActor('b', (db) =>{  changeBook(db, 'b', 'void', (book) => {
      correct(book, ids.invoice, { action: 'void' })
    }) })
    await asActor('a', (db) => {
      const book = readBook(db)
      expect(book.rows.find(row => row.id === ids.receipt)).toMatchObject({ cents: 8000, manual: true })
      expect(book.rows.find(row => row.id === ids.invoice)).toMatchObject({ state: 'void' })
      expect(book.links).toEqual([])
      expect(db.prepare('SELECT action FROM history ORDER BY rev').all().map(row => row.action))
        .toEqual(['register', 'unlink', 'edit', 'void'])
    })
  })

  it('rejects a stale review revision without changing the book', async () => {
    const revision = await asActor('a', db => readBook(db).revision)
    await asActor('b', db => changeBook(db, 'b', 'register', book => register(book, draft('receipt', fields, []))))
    await asActor('a', (db) => {
      expect(() =>{  changeBook(db, 'a', 'void', (book) => { correct(book, book.rows[0]!.id, { action: 'void' }) }, revision) })
        .toThrow(FinanceError)
      expect(readBook(db).rows[0]!.state).toBe('active')
    })
  })

  it('rolls back archived bytes, records and audit when a mutation fails', async () => {
    const file = original(Buffer.from('%PDF-1.7\nrollback'))
    await asActor('a', (db) => {
      expect(() => changeBook(db, 'a', 'register', (book) => {
        saveOriginal(db, file)
        register(book, draft('receipt', fields, [file.id]))
        throw new Error('interrupted')
      })).toThrow('interrupted')
      expect(readBook(db)).toEqual({ revision: 0, rows: [], links: [] })
      expect(() => loadOriginal(db, file.id)).toThrow(FinanceError)
    })
  })

  it('requires an enabled absolute shared scope and an account identity', () => {
    expect(scopeOf({ DSH_FINANCE_ENABLED: '1', DSH_FINANCE_ROOT: root, DSH_FINANCE_ACTOR: ' a ' }))
      .toEqual({ root, actor: 'a' })
    expect(scopeOf({ DSH_FINANCE_ENABLED: '0', DSH_FINANCE_ROOT: root, DSH_FINANCE_ACTOR: 'a' })).toBeUndefined()
    expect(scopeOf({ DSH_FINANCE_ENABLED: '1', DSH_FINANCE_ROOT: 'relative', DSH_FINANCE_ACTOR: 'a' })).toBeUndefined()
    expect(scopeOf({ DSH_FINANCE_ENABLED: '1', DSH_FINANCE_ROOT: root })).toBeUndefined()
    expect(scopeOf({ DSH_FINANCE_ENABLED: '1', DSH_FINANCE_ROOT: root, DSH_FINANCE_ACTOR: 'a', DSH_GATEWAY_USER: 'b' }))
      .toBeUndefined()
  })
})
