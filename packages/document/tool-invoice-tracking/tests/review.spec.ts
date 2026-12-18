/** Human confirmation contracts against a real temporary ledger. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import { expect, it, onTestFinished } from 'vitest'
import { draft, reconcile, register } from '../src/book.ts'
import { confirmBatch, review } from '../src/review.ts'
import { access, changeBook, readBook } from '../src/store.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'finance-review-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const scope = { root, actor: 'finance' }
  const exec = { agent: {}, signal: new AbortController().signal } as ToolExecution
  const fields = { payer: '甲', payee: '乙', date: '2026-12-01', amount: '100.00', bank: '银行' }
  const batch = await access(scope, db => changeBook(db, scope.actor, '登记', (book) => {
    const receipt = register(book, draft('receipt', { ...fields, number: '001' }, ['a']))
    for (const [number, amount] of [['01', '60'], ['02', '40']] as const) {
      register(book, draft('invoice', { ...fields, number, amount, invoiceType: '普通发票' }, [number]))
    }
    return { receipt, ...reconcile(book) }
  }))
  return { scope, exec, batch, read: () => access(scope, readBook) }
}

function answer(select: (question: AskUserQuestionItem) => string[]) {
  return { get: (service: string) => service === 'invoiceTrackingAccess' ? { granted: true } : ({
    ask: async ({ questions }: { questions: AskUserQuestionItem[] }) => ({
      answers: questions.map(question => ({ id: question.id, selected: select(question) })),
    }),
  }) } as unknown as Context
}

it('keeps a skipped split pending, then commits only the selected combination', async () => {
  const { scope, exec, batch, read } = await fixture()
  await confirmBatch(answer(() => []), exec, scope, await read(), batch.suggestions)
  const pending = await read()
  expect(pending.links).toEqual([])
  expect(pending.rows[0]?.pendingMatch).toBe(true)
  const ctx = answer(q => [q.options!.find(item => item.label.includes(' ＋ '))!.label])
  await confirmBatch(ctx, exec, scope, pending, batch.suggestions)
  const done = await read()
  expect(done.links.map(item => item.cents).sort()).toEqual([4000, 6000])
  expect(done.rows.some(row => row.pendingMatch)).toBe(false)
})

it('never infers approval from a skip, unrelated label or cancellation', async () => {
  const { scope, exec, batch, read } = await fixture()
  for (const choice of [[], ['取消'], ['随意文本']]) {
    await review(answer(() => choice), exec, scope, { id: batch.receipt.id, change: { action: 'void' } })
    expect((await read()).rows[0]?.state).toBe('active')
  }
  await review(answer(() => ['作废记录']), exec, scope, { id: batch.receipt.id, change: { action: 'void' } })
  expect((await read()).rows[0]?.state).toBe('void')
})
