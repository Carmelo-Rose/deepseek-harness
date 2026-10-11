/** Root-scoped drafts survive sidebar width changes and closing the dialog. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { FeatureRequestId, FeatureRequestResult } from '../types.ts'

type Draft = {
  open: boolean
  title: string
  description: string
  id: FeatureRequestId | null
  busy: boolean
  result: FeatureRequestResult | null
}

const actions = {
  open: (d: Draft) => { d.open = true },
  close: (d: Draft) => { d.open = false },
  edit: (d: Draft, field: 'title' | 'description', value: string) => {
    if (d.busy || d.result?.ok || d.result?.code === 'unknown' || d.result?.code === 'network'
          || d.result?.code === 'conflict') return
    d[field] = value; d.id = null; d.result = null
  },
  start: (d: Draft, id: FeatureRequestId) => { d.id = id; d.busy = true; d.result = null },
  finish: (d: Draft, result: FeatureRequestResult) => { d.busy = false; d.result = result },
  recover: (d: Draft, reconciled: boolean) => {
    if (!reconciled || d.busy || d.result?.ok !== false
          || (d.result.code !== 'unknown' && d.result.code !== 'conflict')) return
    d.id = null; d.result = null
  },
  reset: (d: Draft) => {
    if (d.busy || !d.result?.ok) return
    d.title = ''; d.description = ''; d.id = null; d.result = null; d.open = false
  },
}

/**
 * Declare the draft and submission-view mutation API; content stays in page memory only.
 * @returns a root-scoped store handle shared by the footer and shell overlay.
 */
export function createRequestStore(): EngineStoreHandle<Draft, typeof actions> {
  return defineStore({
    init: (): Draft => ({ open: false, title: '', description: '', id: null, busy: false, result: null }),
    actions,
  })
}
