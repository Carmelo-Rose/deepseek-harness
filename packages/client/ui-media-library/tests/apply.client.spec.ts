/** The client plugin must register `mediaLibrary` and the sidebar panel that opens it. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'
import { apply, inject, MEDIA_LIBRARY_PANEL_ID } from '../src/client/index.ts'

const cleanup: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
})

it('provides mediaLibrary and the left-sidebar panel when the client plugin applies', async () => {
  const ctx = new Context()
  cleanup.push(() => ctx.fiber.dispose())
  const registered: Array<{ name: string; key?: string; id?: string }> = []
  let selected = ''
  ctx.provide('locale', {
    register: () => () => {},
    bind: () => (key: string) => key,
  })
  ctx.provide('slots', {
    inject: (_name: string, callback: () => () => void) => callback(),
    register: (options: { name: string; key?: string; id?: string }) => {
      registered.push(options)
      return () => {}
    },
  })
  ctx.provide('layout', { selectPanel: (id: string) => { selected = id } })
  ctx.provide('remote.mediaLibrary', {
    list: async () => ({ ok: true, value: { items: [] } }),
  })
  ctx.provide('remote', {
    mediaLibrary: {
      list: async () => ({ ok: true, value: { items: [] } }),
    },
    $on: () => () => {},
  } as never)
  await ctx.plugin({ inject, apply })
  const service = ctx.get('mediaLibrary') as {
    openPicker?: unknown
    openPanel?: () => void
    subjects?: { getSnapshot?: () => unknown }
  } | undefined
  expect(typeof service?.openPicker).toBe('function')
  expect(service?.subjects?.getSnapshot?.()).toEqual([])
  expect(registered).toEqual([
    expect.objectContaining({ name: 'main', key: MEDIA_LIBRARY_PANEL_ID }),
    expect.objectContaining({ name: 'sidebar.panellist', id: MEDIA_LIBRARY_PANEL_ID, order: -10 }),
    expect.objectContaining({ name: 'shell.overlay', id: 'media-library.toast' }),
    expect.objectContaining({ name: 'shell.overlay', id: 'media-library.picker' }),
  ])
  service?.openPanel?.()
  expect(selected).toBe(MEDIA_LIBRARY_PANEL_ID)
})
