/** The dialog and changelog share one store and do not reopen a note the user is already reading. */
import { expect, it } from 'vitest'
import { createReleaseNotesStore } from '../src/client/store.ts'
import { promptTarget } from '../src/client/view.ts'
import type { ReleaseNote } from '../src/types.ts'

const note = { id: '2026-10-14', confirmed: true, features: [], improvements: [], fixes: [] } satisfies ReleaseNote
const browser = { kind: 'browser' } as const

it('keeps the first account result and suppresses the prompt while the changelog is open', () => {
  const first = createReleaseNotesStore().create()
  first.actions.ready(browser, true)
  expect(first.getSnapshot()).toEqual({ phase: { kind: 'ready', scope: browser }, prompt: true, history: false })
  first.actions.ready({ kind: 'account', name: 'ada' }, false)
  expect(first.getSnapshot().phase).toEqual({ kind: 'ready', scope: browser })
  first.actions.acknowledge()
  expect(first.getSnapshot().prompt).toBe(false)

  const reading = createReleaseNotesStore().create()
  reading.actions.openHistory()
  reading.actions.ready(browser, true)
  expect(reading.getSnapshot()).toEqual({ phase: { kind: 'ready', scope: browser }, prompt: false, history: true })
  reading.actions.closeHistory()
  expect(reading.getSnapshot().history).toBe(false)

  const quiet = createReleaseNotesStore().create()
  quiet.actions.ready(browser, false)
  expect(quiet.getSnapshot().prompt).toBe(false)
})

it('opens the latest note only after the account scope is ready', () => {
  expect(promptTarget({ kind: 'pending' }, false, note)).toBeUndefined()
  expect(promptTarget({ kind: 'pending' }, true, undefined)).toBeUndefined()
  expect(promptTarget({ kind: 'pending' }, true, note)).toBeUndefined()
  expect(promptTarget({ kind: 'ready', scope: browser }, true, note)).toEqual({ note, scope: browser })
})
