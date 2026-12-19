/** Human decisions are requested by the host, never inferred from tool arguments. */
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import { allocate, correct, FinanceError, findRow, remaining, type Book, type Change, type Row } from './book.ts'
import { partyName, type Allocation } from './matching.ts'
import { access, changeBook, readBook, type FinanceScope } from './store.ts'

function label(row: Row): string {
  return [row.kind === 'receipt' ? '回单' : '发票', row.date, row.payer, '→', row.payee,
    row.cents ? '¥' + (row.cents / 100).toFixed(2) : '金额待补', row.bank, row.number, row.invoiceType,
    row.note, '#' + row.id.slice(0, 8)].filter(Boolean).join(' ')
}

function describe(book: Book, link: Allocation): string {
  const receipt = findRow(book, link.receiptId)
  const invoice = findRow(book, link.invoiceId)
  let warning = ''
  if (partyName(receipt.payer) !== partyName(invoice.payer) || partyName(receipt.payee) !== partyName(invoice.payee)) {
    warning = '双方名称存在差异，请核对回单户名与开票名称。'
  } else if (receipt.manual) {
    warning = '请复核回单原件后再分配。'
  }
  return [warning + label(receipt), label(invoice),
    '分配 ¥' + (link.cents / 100).toFixed(2)].join(' / ')
}

async function ask(ctx: Context, exec: ToolExecution, questions: AskUserQuestionItem[]) {
  const service = ctx.get('userQuestions')
  if (!exec.agent || !service) throw new FinanceError('当前无法显示确认卡片，未执行变更。')
  const answer = await service.ask({ agent: exec.agent, signal: exec.signal, questions })
  exec.signal.throwIfAborted()
  if (!ctx.get('invoiceTrackingAccess')?.granted) throw new FinanceError('授权已撤销，未执行变更。')
  return answer.answers
}

/** Confirm before committing a correction or manual allocation. The snapshot is not locked while waiting.
 * @param ctx - Live question service.
 * @param exec - Agent and cancellation.
 * @param scope - BC account.
 * @param request - Change proposed by the model.
 * @returns Decision disposition.
 */
export async function review(ctx: Context, exec: ToolExecution, scope: FinanceScope,
  request: { id: string; change: Change } | { links: Allocation[] }): Promise<string> {
  const book = await access(scope, readBook)
  const preview = structuredClone(book)
  const apply = (target: Book) => {
    if ('links' in request) allocate(target, request.links)
    else correct(target, request.id, request.change)
  }
  apply(preview)
  const actions = { edit: '更正单据', unlink: '撤销匹配', void: '作废记录', distinct: '保留为独立记录', merge: '合并重复记录' }
  const title = 'links' in request ? '确认分配' : actions[request.change.action]
  const changes = book.rows.flatMap((row, i) => {
    const after = preview.rows[i]
    if (!after) throw new FinanceError('无法生成记录更正预览')
    const old = remaining(book, row)
    const next = remaining(preview, after)
    if (old === next && JSON.stringify(row) === JSON.stringify(after)) return []
    const retired = after.state === 'void' || after.state === 'merged'
    return [label(row) + '，余额 ¥' + (old / 100).toFixed(2) + '\n变更后 ' +
      (retired ? title : label(after) + '，余额 ¥' + (next / 100).toFixed(2))]
  })
  if (!changes.length) return '没有变更。'
  const lines = 'links' in request ? request.links.map(link => describe(book, link))
    : book.links.filter(link => !preview.links.some(other => link.receiptId === other.receiptId && link.invoiceId === other.invoiceId))
      .map(link => '解除 ' + describe(book, link))
  if ('change' in request && request.change.action === 'merge') {
    lines.push('原件归入 ' + label(findRow(book, request.change.other)))
  }
  const [answer] = await ask(ctx, exec, [{
    id: 'review', question: title + '？', detail: [...changes, ...lines].join('\n\n'),
    options: [{ label: '取消' }, { label: title }],
  }])
  if (answer?.id !== 'review' || answer.selected.length !== 1 || answer.selected[0] !== title || answer.custom) return '未执行变更。'
  await access(scope, (db) => {
    exec.signal.throwIfAborted()
    changeBook(db, scope.actor, title, apply, book.revision)
  })
  return '已完成' + title + '，请重新查询余额。'
}

interface Decision { question: AskUserQuestionItem; options: Map<string, (book: Book) => void> }

function decisions(book: Book, groups: Allocation[][], rowIds?: ReadonlySet<string>): Decision[] {
  const result: Decision[] = []
  for (const row of book.rows) {
    if (rowIds && !rowIds.has(row.id)) continue
    if (row.state !== 'duplicate' && row.state !== 'incomplete') continue
    const options = new Map<string, (target: Book) => void>()
    if (row.state === 'duplicate') {
      options.set('单独登记', (target) => { correct(target, row.id, { action: 'distinct' }) })
      for (const id of row.suspects) {
        const other = book.rows.find(item => item.id === id && item.state === 'active')
        if (other) options.set('保留原记录并补充原件 ' + label(other), (target) => { correct(target, row.id, { action: 'merge', other: id }) })
      }
    } else if (row.kind === 'invoice' && !row.invoiceType && row.date && row.cents && row.number && row.payer && row.payee) {
      for (const invoiceType of ['普通发票', '增值税专用发票']) {
        options.set(invoiceType, (target) => { correct(target, row.id, { action: 'edit', fields: { invoiceType } }) })
      }
    } else continue
    result.push({ question: { id: row.id, question: row.state === 'duplicate' ? '疑似重复，如何处理？' : '请选择发票类型', detail: label(row) }, options })
  }
  const byReceipt = new Map<string, Decision>()
  for (const group of groups) {
    const [first] = group
    if (!first) continue
    const id = first.receiptId
    let item = byReceipt.get(id)
    if (!item) {
      item = { question: { id, question: '选择分配方案', detail: label(findRow(book, id)) }, options: new Map() }
      byReceipt.set(id, item)
      result.push(item)
    }
    const option = group.map(link => describe(book, link)).join(' ＋ ')
    item.options.set(option, (target) => { allocate(target, group) })
  }
  return result
}

/** Ask a batch of review questions after automatic reconciliation. Only submitted choices affect balances.
 * @param ctx - Host context.
 * @param exec - Current root call.
 * @param scope - Role identity.
 * @param book - Snapshot immediately after matching.
 * @param suggestions - Full and partial alternatives.
 * @param rowIds - Uploaded rows to review, or all rows when omitted.
 * @returns Review counts for the conversation.
 */
export async function confirmBatch(
  ctx: Context, exec: ToolExecution, scope: FinanceScope, book: Book,
  suggestions: Allocation[][], rowIds?: ReadonlySet<string>,
): Promise<{ confirmed: number; pending: number }> {
  const items = decisions(book, suggestions, rowIds)
  if (!items.length) return { confirmed: 0, pending: 0 }
  const questions = items.map(({ question, options }) => ({
    ...question, options: [...options.keys(), '暂不处理'].map(value => ({ label: value })),
  }))
  const answers = await ask(ctx, exec, questions)
  const selected = items.flatMap((item) => {
    const answer = answers.find(a => a.id === item.question.id)
    const selected = answer && !answer.custom && answer.selected.length === 1 ? answer.selected[0] : undefined
    const action = selected === undefined ? undefined : item.options.get(selected)
    return action ? [action] : []
  })
  if (selected.length) {
    await access(scope, (db) => {
      exec.signal.throwIfAborted()
      changeBook(db, scope.actor, '批量确认', (target) => {
        for (const action of selected) action(target)
      }, book.revision)
    })
  }
  return { confirmed: selected.length, pending: items.length - selected.length }
}
