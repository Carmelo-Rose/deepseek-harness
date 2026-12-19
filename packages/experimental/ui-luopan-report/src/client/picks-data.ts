/** Shared reads and confirmed writes for recommendation cards and their sidebar. */
import { useEffect, useRef, useState } from 'react'
import type { PickProductView, PicksItemsReply, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import { picksApi } from './api.ts'
import type { PickReviewStore, TestResult } from './picks-review.ts'
import { RECOMMENDED } from './picks-view.ts'

/** Tenant library actions injected into the list and details. */
export type LibraryApi = Pick<typeof picksApi, 'put' | 'remove' | 'result'>
type Load = (signal: AbortSignal) => Promise<PicksItemsReply>
type Change = 'put' | 'remove' | { result: TestResult | null }
type WriteFailure = 'failed' | 'unknown'
type WriteError = { kind: WriteFailure; check?: { key: string; change: Change; revision: number } }

function matches(saved: PickProductView[], key: string, change: Change): boolean {
  const entry = saved.find(item => item.key === key)
  if (change === 'put') return entry !== undefined
  if (change === 'remove') return entry === undefined
  return entry !== undefined && (entry.result ?? null) === change.result
}

/**
 * Load the authorized card and refresh it after a library change.
 * @param load - cancellable read for this card's authorized coordinates.
 * @param review - shared invalidation signal for library writes and new publications.
 * @returns current card data, failure state and a retry callback.
 */
export function usePickData(load: Load, review: PickReviewStore): {
  reply: PicksItemsReply | undefined
  failed: boolean
  refreshing: boolean
  readRevision: number | undefined
  retry: () => void
} {
  const revision = review.useRevision()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{ load: Load; revision: number; reply?: PicksItemsReply; failed?: boolean }>()
  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal).then((reply) => {
      if (!controller.signal.aborted) {
        review.observePublication(reply.card.date, reply.latestPickId ?? reply.card.pickId)
        setState({ load, revision, reply })
      }
    }, () => {
      if (!controller.signal.aborted) setState({ load, revision, failed: true })
    })
    return () => { controller.abort() }
  }, [load, revision, attempt, review])
  const current = state?.load === load ? state : undefined
  return {
    reply: current?.reply,
    failed: current?.failed === true,
    refreshing: current?.revision !== revision,
    readRevision: current?.reply === undefined ? undefined : current.revision,
    retry: () => { setState(undefined); setAttempt(value => value + 1) },
  }
}

/**
 * Serialize library actions and expose their pending and failure states.
 * @param review - connection-scoped list invalidation.
 * @param api - tenant library transport.
 * @param currentCard - card authorizing changes to already-saved records.
 * @param load - authorized read of the current tenant's saved list.
 * @param data - most recently loaded list and the revision at which its read started.
 * @returns a write action and its pending or failure state.
 */
export function usePickWriter(
  review: PickReviewStore, api: LibraryApi, currentCard: PicksItemsRequest, load: Load,
  data: Pick<ReturnType<typeof usePickData>, 'reply' | 'readRevision' | 'refreshing' | 'failed'>,
): {
  write: (product: PickProductView, change: Change) => Promise<boolean>
  busy: string | undefined
  blocked: boolean
  failure: WriteFailure | undefined
} {
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState<string>()
  const [failure, setFailure] = useState<WriteError>()
  useEffect(() => {
    setBusy(undefined)
    setFailure(undefined)
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [review, currentCard.sessionId, currentCard.pickId])
  const check = failure?.check
  const confirmed = check !== undefined && data.readRevision !== undefined && data.readRevision >= check.revision
    && data.reply?.saved !== undefined && matches(data.reply.saved, check.key, check.change)
  useEffect(() => {
    if (confirmed) setFailure(undefined)
  }, [confirmed])
  const blocked = busy !== undefined || data.refreshing || data.failed || data.reply?.saved === undefined
  const write = async (product: PickProductView, change: Change): Promise<boolean> => {
    if (active.current !== null || blocked) return false
    const card = change === 'put' ? product.sources.find(evidence => evidence.item.verdict === RECOMMENDED) : currentCard
    if (card === undefined) {
      setFailure({ kind: 'failed' })
      return false
    }
    const controller = new AbortController()
    const aborted = (): boolean => controller.signal.aborted
    active.current = controller
    setBusy(product.key)
    setFailure(undefined)
    let error: WriteFailure | undefined
    const coordinates = { key: product.key, sessionId: card.sessionId, pickId: card.pickId }
    try {
      if (change === 'put') await api.put(coordinates, controller.signal)
      else if (change === 'remove') await api.remove(coordinates, controller.signal)
      else await api.result({ ...coordinates, result: change.result }, controller.signal)
      return !aborted()
    } catch (_error) {
      if (aborted()) return false
      let saved: PickProductView[] | undefined
      try {
        saved = (await load(controller.signal)).saved
      } catch (_readError) {
        if (!aborted()) error = 'unknown'
        return false
      }
      if (aborted()) return false
      if (saved === undefined) error = 'unknown'
      else if (matches(saved, product.key, change)) return true
      else error = 'failed'
      return false
    } finally {
      const revision = review.invalidate()
      if (active.current === controller) {
        active.current = null
        if (!aborted()) {
          setBusy(undefined)
          if (error !== undefined) setFailure({ kind: error, check: { key: product.key, change, revision } })
        }
      }
    }
  }
  return { write, busy, blocked, failure: confirmed ? undefined : failure?.kind }
}
