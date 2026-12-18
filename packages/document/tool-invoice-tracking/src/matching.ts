/** Receipt and invoice matching using integer amounts in cents. */

/** One receipt or invoice. Invoice payers are buyers and payees are sellers. */
export interface MatchEntry {
  id: string
  kind: 'receipt' | 'invoice'
  payer: string
  payee: string
  date: string
  cents: number
  number: string
  bank: string
}

/** An amount assigned from one receipt to one invoice. */
export interface Allocation {
  receiptId: string
  invoiceId: string
  cents: number
}

function textKey(value: string): string {
  return value.trim().replace(/\s+/gu, ' ')
}

/** Compare names without changing the archived punctuation or stripping annotations.
 * @param value Original party name.
 * @returns Matching key with consistent round parentheses.
 */
export function partyName(value: string): string {
  return textKey(value).replaceAll('（', '(').replaceAll('）', ')')
}

function partyKey(entry: MatchEntry): string | undefined {
  const payer = partyName(entry.payer)
  const payee = partyName(entry.payee)
  return payer && payee ? JSON.stringify([payer, payee]) : undefined
}

function sameDetails(left: MatchEntry, right: MatchEntry): boolean {
  return textKey(left.payer) === textKey(right.payer) && textKey(left.payee) === textKey(right.payee)
    && textKey(left.date) === textKey(right.date) && left.cents === right.cents
}

/**
 * Identify a duplicate by document number and its details, or flag uncertain records for review.
 * Receipt numbers are scoped to a bank. Different known numbers remain separate records.
 * @param entry - Record being registered.
 * @param existing - Previously registered records.
 * @returns An exact duplicate ID when identified and IDs requiring review.
 */
export function duplicates(entry: MatchEntry, existing: readonly MatchEntry[]): { exact?: string; suspect: string[] } {
  const number = textKey(entry.number)
  const bank = textKey(entry.bank)
  const suspect: string[] = []
  let exact: string | undefined
  for (const other of existing) {
    if (entry.id === other.id || entry.kind !== other.kind) continue
    const otherNumber = textKey(other.number)
    const otherBank = textKey(other.bank)
    if (number && otherNumber) {
      if (number !== otherNumber) continue
      if (entry.kind === 'receipt' && bank && otherBank && bank !== otherBank) continue
      if (entry.kind === 'receipt' && (!bank || !otherBank)) {
        suspect.push(other.id)
      } else if (sameDetails(entry, other)) {
        exact ??= other.id
      } else {
        suspect.push(other.id)
      }
    } else if (sameDetails(entry, other)) {
      suspect.push(other.id)
    }
  }
  return exact === undefined ? { suspect } : { exact, suspect }
}

type Balance = { entry: MatchEntry; cents: number; allocated: boolean }
type Party = { receipts: Balance[]; invoices: Balance[] }

function positiveCents(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

function allocation(receipt: Balance, invoice: Balance, cents: number): Allocation {
  return { receiptId: receipt.entry.id, invoiceId: invoice.entry.id, cents }
}

function sumBelow(items: readonly Balance[], amount: number): number {
  let total = 0
  for (const item of items) {
    if (item.cents < amount) total = Math.min(Number.MAX_SAFE_INTEGER, total + item.cents)
  }
  return total
}

/** Check whether this record could participate in a split or merge of the same parties. */
function groupConflict(item: Balance, own: readonly Balance[], other: readonly Balance[]): boolean {
  if (sumBelow(other, item.cents) >= item.cents) return true
  return other.some(target => target.cents > item.cents && sumBelow(own, target.cents) >= target.cents)
}

/** Find one exact split without enumerating all subsets. */
function split(target: Balance, items: readonly Balance[]): Balance[] {
  const smaller = items.filter(item => item.cents < target.cents)
  const byAmount = new Map<number, Balance>()
  for (const item of smaller) {
    const complement = byAmount.get(target.cents - item.cents)
    if (complement !== undefined) return [complement, item]
    byAmount.set(item.cents, item)
  }
  const selected: Balance[] = []
  let remaining = target.cents
  for (const item of [...smaller].sort((left, right) => right.cents - left.cents)) {
    if (item.cents > remaining) continue
    selected.push(item)
    remaining -= item.cents
    if (remaining === 0) return selected
  }
  return []
}

/**
 * Match equal balances for the same parties only when the pair is unique and has no possible split or merge.
 * Suggestions include partial pairs and one exact split per target when found. They are not exhaustive.
 * Previously allocated records always require review, even when their remaining balances match.
 * @param entries - Receipts and invoices with stable, unique IDs and amounts in cents.
 * @param allocations - Existing allocations, which reduce both records' balances.
 * @returns Unambiguous automatic allocations and alternative allocations for review.
 */
export function matchEntries(
  entries: readonly MatchEntry[],
  allocations: readonly Allocation[],
): { automatic: Allocation[]; suggestions: Allocation[][] } {
  const byId = new Map<string, MatchEntry>()
  const duplicateIds = new Set<string>()
  for (const entry of entries) {
    if (byId.has(entry.id)) duplicateIds.add(entry.id)
    byId.set(entry.id, entry)
  }
  const used = new Map<string, number>()
  const blocked = new Set<string>(duplicateIds)
  const allocated = new Set<string>()
  for (const item of allocations) {
    allocated.add(item.receiptId)
    allocated.add(item.invoiceId)
    const receipt = byId.get(item.receiptId)
    const invoice = byId.get(item.invoiceId)
    if (!positiveCents(item.cents) || receipt?.kind !== 'receipt' || invoice?.kind !== 'invoice') {
      blocked.add(item.receiptId)
      blocked.add(item.invoiceId)
      continue
    }
    for (const entry of [receipt, invoice]) {
      const total = (used.get(entry.id) ?? 0) + item.cents
      if (!Number.isSafeInteger(total) || total > entry.cents) blocked.add(entry.id)
      used.set(entry.id, total)
    }
  }

  const parties = new Map<string, Party>()
  for (const entry of entries) {
    const key = partyKey(entry)
    if (key === undefined || blocked.has(entry.id) || !positiveCents(entry.cents)) continue
    const cents = entry.cents - (used.get(entry.id) ?? 0)
    if (cents <= 0) continue
    const party: Party = parties.get(key) ?? { receipts: [], invoices: [] }
    const balance = { entry, cents, allocated: allocated.has(entry.id) }
    if (entry.kind === 'receipt') party.receipts.push(balance)
    else party.invoices.push(balance)
    parties.set(key, party)
  }

  const automatic: Allocation[] = []
  const suggestions: Allocation[][] = []
  for (const { receipts, invoices } of parties.values()) {
    const matched = new Set<string>()
    for (const receipt of receipts) {
      const equalInvoices = invoices.filter(invoice => invoice.cents === receipt.cents)
      if (receipt.allocated || equalInvoices.length !== 1
        || receipts.filter(other => other.cents === receipt.cents).length !== 1) continue
      const invoice = equalInvoices[0]
      if (invoice === undefined || invoice.allocated
        || groupConflict(receipt, receipts, invoices) || groupConflict(invoice, invoices, receipts)) continue
      automatic.push(allocation(receipt, invoice, receipt.cents))
      matched.add(receipt.entry.id)
      matched.add(invoice.entry.id)
    }

    const pendingReceipts = receipts.filter(item => !matched.has(item.entry.id))
    const pendingInvoices = invoices.filter(item => !matched.has(item.entry.id))
    for (const receipt of pendingReceipts) {
      for (const invoice of pendingInvoices) {
        suggestions.push([allocation(receipt, invoice, Math.min(receipt.cents, invoice.cents))])
      }
      const parts = split(receipt, pendingInvoices)
      if (parts.length > 1) suggestions.push(parts.map(invoice => allocation(receipt, invoice, invoice.cents)))
    }
    for (const invoice of pendingInvoices) {
      const parts = split(invoice, pendingReceipts)
      if (parts.length > 1) suggestions.push(parts.map(receipt => allocation(receipt, invoice, receipt.cents)))
    }
  }
  // A bank account annotation is evidence for review only. Keep exact matching and deduplication separate.
  const settled = new Set(automatic.flatMap(link => [link.receiptId, link.invoiceId]))
  for (const { receipts } of parties.values()) {
    for (const receipt of receipts) {
      const row = receipt.entry
      if (receipt.allocated || settled.has(row.id)) continue
      for (const role of ['payer', 'payee'] as const) {
        const base = textKey(row[role]).replace(/\s*(?:（个体工商户）|\(个体工商户\))$/u, '')
        if (base.length < 2 || base === textKey(row[role])) continue
        const key = partyKey({ ...row, [role]: base })
        for (const invoice of key ? parties.get(key)?.invoices ?? [] : []) {
          if (!invoice.allocated && !settled.has(invoice.entry.id) && receipt.cents === invoice.cents) {
            suggestions.push([allocation(receipt, invoice, receipt.cents)])
          }
        }
      }
    }
  }
  return { automatic, suggestions }
}
