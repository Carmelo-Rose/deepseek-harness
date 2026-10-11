/** Root-scoped drafts survive sidebar width changes and closing the dialog. */
import { defineStore } from '@deepseek-ai/dsh-client-store'
import type { FeatureRequestId, FeatureRequestResult } from '../types.ts'

type Draft = {
  open: boolean
  title: string
  description: string
  id: FeatureRequestId | null
  busy: boolean
  result: FeatureRequestResult | null
}

/**
 * Declare the draft and submission-view mutation API; content stays in page memory only.
 * @returns a root-scoped store handle shared by the footer and shell overlay.
 */
export function createRequestStore() {
  return defineStore({
    init: (): Draft => ({ open: false, title: '', description: '', id: null, busy: false, result: null }),
    actions: {
      open: (d) => { d.open = true },
      close: (d) => { d.open = false },
      edit: (d, field: 'title' | 'description', value: string) => {
        if (d.busy || d.result?.ok || d.result?.code === 'unknown' || d.result?.code === 'network'
          || d.result?.code === 'conflict') return
        d[field] = value; d.id = null; d.result = null
      },
      start: (d, id: FeatureRequestId) => { d.id = id; d.busy = true; d.result = null },
      finish: (d, result: FeatureRequestResult) => { d.busy = false; d.result = result },
      reset: (d) => {
        if (d.busy || !d.result?.ok) return
        d.title = ''; d.description = ''; d.id = null; d.result = null; d.open = false
      },
    },
  })
}
