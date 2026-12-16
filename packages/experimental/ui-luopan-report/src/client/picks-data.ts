/** Shared reads and confirmed writes for recommendation cards and their sidebar. */
import { useEffect, useRef, useState } from 'react'
import type { PickProductView, PicksItemsReply, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import { picksApi } from './api.ts'
import type { PickReviewStore, TestResult } from './picks-review.ts'
import { RECOMMENDED } from './picks-view.ts'

/** Tenant library actions injected into the list and details. */
export type LibraryApi = Pick<typeof picksApi, 'put' | 'remove' | 'result'>
type Load = (signal: AbortSignal) => Promise<PicksItemsReply>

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
    retry: () => { setState(undefined); setAttempt(value => value + 1) },
  }
}

/**
 * Serialize library actions and expose their pending and failure states.
 * @param review - connection-scoped list invalidation.
 * @param api - tenant library transport.
 * @param currentCard - card authorizing changes to already-saved records.
 * @returns a write action and its pending or failed state.
 */
export function usePickWriter(review: PickReviewStore, api: LibraryApi, currentCard: PicksItemsRequest): {
  write: (product: PickProductView, change: 'put' | 'remove' | { result: TestResult | null }) => Promise<boolean>
  busy: string | undefined
  failed: boolean
} {
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => () => { active.current?.abort() }, [])
  const write = async (product: PickProductView, change: 'put' | 'remove' | { result: TestResult | null }): Promise<boolean> => {
    if (active.current !== null) return false
    const card = change === 'put' ? product.sources.find(evidence => evidence.item.verdict === RECOMMENDED) : currentCard
    if (card === undefined) {
      setFailed(true)
      return false
    }
    const controller = new AbortController()
    active.current = controller
    setBusy(product.key)
    setFailed(false)
    const coordinates = { key: product.key, sessionId: card.sessionId, pickId: card.pickId }
    try {
      if (change === 'put') await api.put(coordinates, controller.signal)
      else if (change === 'remove') await api.remove(coordinates, controller.signal)
      else await api.result({ ...coordinates, result: change.result }, controller.signal)
      return !controller.signal.aborted
    } catch (_error) {
      // Re-read the saved list even when the server's write receipt did not arrive.
      if (!controller.signal.aborted) setFailed(true)
      return false
    } finally {
      active.current = null
      review.invalidate()
      if (!controller.signal.aborted) setBusy(undefined)
    }
  }
  return { write, busy, failed }
}
