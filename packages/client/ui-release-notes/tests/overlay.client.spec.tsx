// @vitest-environment jsdom
/** The latest confirmed note opens once per browser and account; settings lists the rest. */
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject } from '../src/client/index.ts'
import { en, zh } from '../src/client/locales.ts'
import { ReleaseNotesOverlay, ReleaseNotesRow, type ReleaseNotesInjected } from '../src/client/ReleaseNotes.tsx'
import { RELEASE_NOTES_BROWSER_SEEN_KEY, seenStorageKey, writeSeen } from '../src/client/seen.ts'
import { createReleaseNotesStore } from '../src/client/store.ts'
import { apply as hostApply } from '../src/index.ts'
import type { ReleaseNote, ReleaseNoteScope } from '../src/types.ts'

usePinnedBrowserLanguages('zh-CN')

const runtimes: SlotTestRuntime[] = []
afterEach(async () => {
  cleanup()
  for (const runtime of runtimes) await runtime.dispose()
  runtimes.length = 0
  localStorage.clear()
  vi.restoreAllMocks()
})

const older: ReleaseNote = {
  id: '2026-10-01', confirmed: true,
  features: [{ zh: '更早的功能', en: 'Earlier feature' }],
  improvements: [],
  fixes: [{ zh: '只有中文的修复' }],
}
const latest: ReleaseNote = {
  id: '2026-10-14', confirmed: true,
  features: [{ zh: '新的功能', en: 'New feature' }],
  improvements: [{ zh: '一项改进', en: 'One improvement' }],
  fixes: [],
}
const hidden: ReleaseNote = {
  id: '2026-11-01', confirmed: false,
  features: [{ zh: '未确认的功能', en: 'Unconfirmed feature' }],
  improvements: [], fixes: [],
}

async function mounted(plugin: boolean, notes: readonly ReleaseNote[] = [], language: 'zh' | 'en' = 'zh', prepare?: ReleaseNotesInjected['prepare']) {
  const runtime = await SlotTestRuntime.create()
  runtimes.push(runtime)
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale(language)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({
    'shell.overlay': { kind: 'list', scope: 'root' },
    'settings.general.item': { kind: 'list', scope: 'root' },
  })
  if (plugin) {
    await runtime.mount({ inject: [...inject], apply })
  } else {
    locale.register('release-notes', { zh, en })
    const store = createReleaseNotesStore()
    const active = createSnapshotStore(language)
    const injected = (): ReleaseNotesInjected => ({
      notes,
      prepare: prepare ?? (async () => ({ scope: { kind: 'browser' }, prompt: true })),
      remember: (scope, id) => { writeSeen(localStorage, scope, id) },
      hooks: { language: active },
    })
    runtime.slots.register({
      name: 'shell.overlay', id: 'release-notes', locale: 'release-notes', store, inject: injected,
    }, ReleaseNotesOverlay)
    runtime.slots.register({
      name: 'settings.general.item', id: 'release-notes', order: 101, locale: 'release-notes', store, inject: injected,
    }, ReleaseNotesRow)
  }
  runtime.renderSlot('shell.overlay', {})
  runtime.renderSlot('settings.general.item', {})
  return { runtime, locale }
}

function dialog(name: string): HTMLElement {
  return screen.getByRole('dialog', { name })
}

it('shows the bundled note once for each browser and gateway account', async () => {
  expect(hostApply).not.toThrow()
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }))
  const first = await mounted(true)
  await waitFor(() => { expect(dialog('2026-10-21 更新')).toBeTruthy() })
  expect(screen.getByRole('heading', { name: '新功能' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '改进' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '修复' })).toBeTruthy()
  expect(screen.getByText('侧边栏里可以把会话拖进别的工作区，也能拖回「未分组」。')).toBeTruthy()
  expect(screen.getByText('马克华菲围巾模板转为正式，支持九页详情和参数卡。')).toBeTruthy()
  expect(screen.getByText('优化围巾人脸衔接、文字背景和细节页效果。')).toBeTruthy()
  expect(screen.getByText('修复马克华菲帽子放大预览只显示一张的问题，可翻看全部九页。')).toBeTruthy()
  first.locale.setLocale('en')
  await waitFor(() => { expect(dialog('2026-10-21 update')).toBeTruthy() })
  // The 10-21 entry has no English, so the English dialog shows the Chinese sentence.
  expect(screen.getByText('不在图片生成里时点「查看」，也能直接切过去并定位到刚保存的灵感模板。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.acknowledge }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-10-21')
  await mounted(true)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-10-21')

  vi.mocked(fetch).mockResolvedValue(Response.json({ name: '李', displayName: '李', console: false }))
  await mounted(true)
  await waitFor(() => { expect(dialog('2026-10-21 更新')).toBeTruthy() })
  fireEvent.click(screen.getByRole('button', { name: zh.acknowledge }))
  expect(localStorage.getItem(seenStorageKey({ kind: 'account', name: '李' }))).toBe('2026-10-21')
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-10-21')
})

it.each([
  ['gateway error', () => new Response(null, { status: 503 })],
  ['HTML fallback', () => new Response('<html>fallback</html>', { status: 200, headers: { 'content-type': 'text/html' } })],
  ['missing login', () => Response.json({ displayName: 'Ada' })],
])('keeps history available without recording a scope for %s', async (_reason, response) => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response())
  await mounted(true)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.length).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: zh.entry }))
  expect(dialog(zh.historyTitle)).toBeTruthy()
  expect(localStorage.length).toBe(0)
})

it('shows only the latest confirmed note, then lists every confirmed note from settings', async () => {
  await mounted(false, [older, hidden, latest])
  await waitFor(() => { expect(dialog(`${latest.id} 更新`)).toBeTruthy() })
  expect(screen.queryByText('更早的功能')).toBeNull()
  expect(screen.queryByText('未确认的功能')).toBeNull()
  expect(screen.queryByRole('heading', { name: '修复' })).toBeNull()
  expect(screen.getByText('新的功能')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: zh.acknowledge }))
  fireEvent.click(screen.getByRole('button', { name: zh.entry }))
  const history = dialog(zh.historyTitle)
  expect(history.textContent?.indexOf('2026-10-14')).toBeLessThan(history.textContent?.indexOf('2026-10-01') ?? -1)
  expect(screen.getByText('更早的功能')).toBeTruthy()
  expect(screen.queryByText('未确认的功能')).toBeNull()
  fireEvent.click(screen.getAllByRole('button', { name: zh.close })[0]!)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('falls back to Chinese sentences and shows an empty changelog when nothing is confirmed', async () => {
  const english = await mounted(false, [older], 'en', async () => ({ scope: { kind: 'browser' }, prompt: true }))
  await waitFor(() => { expect(dialog('2026-10-01 update')).toBeTruthy() })
  expect(screen.getByRole('heading', { name: en['group.fixes'] })).toBeTruthy()
  expect(screen.getByText('只有中文的修复')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.acknowledge }))
  await english.runtime.dispose()
  runtimes.length = 0

  await mounted(false, [], 'zh', async () => ({ scope: { kind: 'browser' }, prompt: true }))
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.entry }))
  expect(screen.getByText(zh.empty)).toBeTruthy()
})

it.each(['acknowledge', 'escape', 'mask'] as const)('records the seen id when the latest note closes by %s', async (mode) => {
  const scope: ReleaseNoteScope = { kind: 'account', name: 'ada' }
  await mounted(false, [latest], 'zh', async () => ({ scope, prompt: true }))
  await waitFor(() => { expect(dialog('2026-10-14 更新')).toBeTruthy() })
  if (mode === 'acknowledge') fireEvent.click(screen.getByRole('button', { name: zh.acknowledge }))
  if (mode === 'escape') fireEvent.keyDown(document, { key: 'Escape' })
  if (mode === 'mask') {
    const mask = dialog('2026-10-14 更新').parentElement?.querySelector('[aria-hidden="true"]')
    if (!(mask instanceof HTMLElement)) throw new Error('release notes test: mask missing')
    fireEvent.click(mask)
  }
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(seenStorageKey(scope))).toBe('2026-10-14')
})

it('leaves the seen id unchanged when the changelog closes', async () => {
  await mounted(false, [latest], 'zh', async () => ({ scope: { kind: 'browser' }, prompt: false }))
  await act(async () => { await Promise.resolve() })
  fireEvent.click(screen.getByRole('button', { name: zh.entry }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBeNull()
})

it('drops an account result that arrives after the dialog unmounts', async () => {
  let resolveDecision: (value: { scope: ReleaseNoteScope; prompt: boolean }) => void = () => {}
  const runtime = await mounted(false, [latest], 'zh', () => new Promise((resolve) => { resolveDecision = resolve }))
  await act(async () => { await Promise.resolve() })
  await runtime.runtime.dispose()
  runtimes.length = 0
  resolveDecision({ scope: { kind: 'browser' }, prompt: true })
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('stays closed when the account lookup does not finish', async () => {
  await mounted(false, [latest], 'zh', async () => undefined)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: zh.entry })).toBeTruthy()
})

it('removes both registrations when the plugin stops', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }))
  const { runtime } = await mounted(true)
  await waitFor(() => { expect(screen.getByRole('dialog')).toBeTruthy() })
  await runtime.dispose()
  runtimes.length = 0
  expect(runtime.slots.entries('shell.overlay')).toHaveLength(0)
  expect(runtime.slots.entries('settings.general.item')).toHaveLength(0)
})
