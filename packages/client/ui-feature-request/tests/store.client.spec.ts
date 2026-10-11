/** Draft recovery distinguishes known rejections from uncertain writes. */
import { describe, expect, it } from 'vitest'
import { createRequestStore } from '../src/client/store.ts'
import type { FeatureRequestId } from '../src/types.ts'

const id = 'a9d47fab-abcd-4567-9234-111111111111' as FeatureRequestId

describe('request drafts', () => {
  it('retains content on close/reopen and on failure', () => {
    const store = createRequestStore().create()
    store.actions.edit('title', 'my request')
    store.actions.edit('description', 'my description')
    store.actions.open()
    store.actions.start(id)
    store.actions.close()
    store.actions.finish({ ok: false, code: 'upstream' })
    store.actions.open()
    expect(store.getSnapshot()).toMatchObject({ open: true, title: 'my request', description: 'my description', id })
    store.actions.edit('title', 'updated')
    expect(store.getSnapshot()).toMatchObject({ title: 'updated', id: null, result: null })
  })

  it.each(['network', 'unknown', 'conflict'] as const)('keeps original identity/content for %s recovery', (code) => {
    const store = createRequestStore().create()
    store.actions.edit('title', 'original')
    store.actions.start(id)
    store.actions.finish({ ok: false, code })
    store.actions.edit('title', 'changed')
    expect(store.getSnapshot()).toMatchObject({ title: 'original', id, result: { ok: false, code } })
    store.actions.reset()
    expect(store.getSnapshot().title).toBe('original')
  })

  it('clears only after confirmed success and explicit close', () => {
    const store = createRequestStore().create()
    store.actions.edit('title', 'original')
    store.actions.start(id)
    store.actions.edit('title', 'busy edit')
    expect(store.getSnapshot().title).toBe('original')
    store.actions.finish({ ok: true, number: 42, url: 'https://github.com/Carmelo-Rose/deepseek-harness/issues/42' })
    store.actions.reset()
    expect(store.getSnapshot()).toMatchObject({ title: '', description: '', id: null, open: false })
  })
})
