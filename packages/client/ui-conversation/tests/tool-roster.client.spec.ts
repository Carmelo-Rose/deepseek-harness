// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type {} from '../src/client/contract/slots.ts'
import { composerToolRoster } from '../src/client/composer/tool-roster.ts'

async function fixture() {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  await runtime.root.declare({
    'conversation.input.left': { kind: 'list', scope: 'session' },
  }, (_props: { renderSlot?: unknown }) => null)
  const locale = createSnapshotStore<LocaleSnapshot>({ active: 'en', locales: [], revision: 0 })
  return { slots: runtime.slots, locale, roster: composerToolRoster(runtime.slots, locale) }
}

it('lists one live winner per tool in the same order as the slot renderer', async () => {
  const { slots, roster } = await fixture()
  slots.register({ name: 'conversation.input.left', id: 'image2', label: 'Base image', order: 20 }, () => null)
  slots.register({ name: 'conversation.input.left', id: 'reverse', label: 'Reverse', order: 10 }, () => null)
  const removeOverride = slots.register({
    name: 'conversation.input.left', id: 'image2', priority: -1, label: 'Tenant image', order: 30,
  }, () => null)
  expect(roster.getSnapshot()).toEqual([
    { id: 'reverse', label: 'Reverse' }, { id: 'image2', label: 'Tenant image' },
  ])
  removeOverride()
  expect(roster.getSnapshot()).toEqual([
    { id: 'reverse', label: 'Reverse' }, { id: 'image2', label: 'Base image' },
  ])
})

it('refreshes localized names and removes withdrawn tools without changing a stable snapshot', async () => {
  const { slots, locale, roster } = await fixture()
  const remove = slots.register({
    name: 'conversation.input.left', id: 'image2',
    label: () => locale.getSnapshot().active === 'en' ? 'Image' : '图片',
  }, () => null)
  const first = roster.getSnapshot()
  expect(roster.getSnapshot()).toBe(first)
  const changed = vi.fn()
  const unsubscribe = roster.subscribe(changed)
  onTestFinished(unsubscribe)
  locale.set({ active: 'zh', locales: [], revision: 1 })
  expect(changed).toHaveBeenCalledOnce()
  expect(roster.getSnapshot()).toEqual([{ id: 'image2', label: '图片' }])
  remove()
  expect(roster.getSnapshot()).toEqual([])
  unsubscribe()
})

it('carries a localized status tag and omits it when the entry declares none', async () => {
  const { slots, locale, roster } = await fixture()
  slots.register({
    name: 'conversation.input.left', id: 'video', order: 20,
    label: 'Video', tag: () => locale.getSnapshot().active === 'en' ? 'Beta' : '实验',
  }, () => null)
  slots.register({ name: 'conversation.input.left', id: 'image', order: 10, label: 'Image' }, () => null)
  expect(roster.getSnapshot()).toEqual([
    { id: 'image', label: 'Image' },
    { id: 'video', label: 'Video', tag: 'Beta' },
  ])
  locale.set({ active: 'zh', locales: [], revision: 1 })
  expect(roster.getSnapshot()).toEqual([
    { id: 'image', label: 'Image' },
    { id: 'video', label: 'Video', tag: '实验' },
  ])
})
