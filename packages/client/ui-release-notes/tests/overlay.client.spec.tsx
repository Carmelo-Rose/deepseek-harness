// @vitest-environment jsdom
/** The latest confirmed note opens once per browser and account; settings lists the rest. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject } from '../src/client/index.ts'
import { en, zh } from '../src/client/locales.ts'
import css from '../src/client/ReleaseNotes.module.css'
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
const middle: ReleaseNote = {
  id: '2026-10-07', confirmed: true,
  headline: { zh: '中间这一版的标题', en: 'Headline for the middle release' },
  features: [
    { zh: '中间功能一', en: 'Middle feature one' },
    { zh: '中间功能二', en: 'Middle feature two' },
  ],
  improvements: [{ zh: '中间改进', en: 'Middle improvement' }],
  fixes: [],
}
const quiet: ReleaseNote = {
  id: '0draft', confirmed: true,
  features: [], improvements: [], fixes: [],
}
const latest: ReleaseNote = {
  id: '2026-10-14', confirmed: true,
  headline: { zh: '会话可以拖到别的工作区了', en: 'Sessions can move to another workspace' },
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

function expectGroupTone(name: string, tone: string, count: number): void {
  const tags = screen.getAllByText(name)
  expect(tags).toHaveLength(count)
  for (const tag of tags) expect(tag.getAttribute('data-tone')).toBe(tone)
}

it('shows the bundled note once for each browser and gateway account', async () => {
  expect(hostApply).not.toThrow()
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }))
  const first = await mounted(true)
  await waitFor(() => { expect(dialog('2026 年 10 月 31 日 更新')).toBeTruthy() })
  expectGroupTone('新功能', 'success', 1)
  expectGroupTone('改进', 'neutral', 1)
  expectGroupTone('修复', 'warning', 1)
  const groupTag = css.groupTag
  if (groupTag === undefined) throw new Error('release notes test: groupTag class missing')
  expect(screen.getByText('新功能').classList.contains(groupTag)).toBe(true)
  expect(screen.getByText('合规检测支持拼多多商品链接，读取手机预览中的标题、主图、SKU 和详情图。')).toBeTruthy()
  expect(screen.getByText('人物照片逐张检查右下角的「AI生成」标注，拼接图中的照片也分别核查。')).toBeTruthy()
  expect(screen.getByText('合规报告把要修改和需确认的问题分组展示，点选问题即可查看对应图片和修改建议。')).toBeTruthy()
  expect(screen.getByText('修复罗盘日报恢复异常，重新打开后可继续查看报告并接收后续日报。')).toBeTruthy()
  first.locale.setLocale('en')
  await waitFor(() => { expect(dialog('October 31, 2026 update')).toBeTruthy() })
  expect(screen.getByText('合规检测支持拼多多商品链接，读取手机预览中的标题、主图、SKU 和详情图。')).toBeTruthy()
  expect(screen.getByText('人物照片逐张检查右下角的「AI生成」标注，拼接图中的照片也分别核查。')).toBeTruthy()
  expect(screen.getByText('合规报告把要修改和需确认的问题分组展示，点选问题即可查看对应图片和修改建议。')).toBeTruthy()
  expect(screen.getByText('修复罗盘日报恢复异常，重新打开后可继续查看报告并接收后续日报。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.acknowledge }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-10-31')
  await mounted(true)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-10-31')

  vi.mocked(fetch).mockResolvedValue(Response.json({ name: '李', displayName: '李', console: false }))
  await mounted(true)
  await waitFor(() => { expect(dialog('2026 年 10 月 31 日 更新')).toBeTruthy() })
  fireEvent.click(screen.getByRole('button', { name: zh.acknowledge }))
  expect(localStorage.getItem(seenStorageKey({ kind: 'account', name: '李' }))).toBe('2026-10-31')
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-10-31')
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
  await mounted(false, [older, hidden, middle, quiet, latest])
  await waitFor(() => { expect(dialog('2026 年 10 月 14 日 更新')).toBeTruthy() })
  expect(screen.queryByText('更早的功能')).toBeNull()
  expect(screen.queryByText('未确认的功能')).toBeNull()
  expect(screen.queryByText(latest.headline?.zh ?? '')).toBeNull()
  expectGroupTone('新功能', 'success', 1)
  expectGroupTone('改进', 'neutral', 1)
  expect(screen.queryByText('修复')).toBeNull()
  expect(screen.getByText('新的功能')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: zh.acknowledge }))
  fireEvent.click(screen.getByRole('button', { name: zh.entry }))
  const history = dialog(zh.historyTitle)
  const title = screen.getByRole('heading', { level: 2, name: zh.historyTitle })
  const frame = title.parentElement?.parentElement
  const body = frame?.lastElementChild
  const acknowledge = screen.getByRole('button', { name: zh.acknowledge })
  const historyContent = css.historyContent
  if (historyContent === undefined) throw new Error('release notes test: historyContent class missing')
  expect(frame?.classList.contains(historyContent)).toBe(true)
  expect(body?.contains(title)).toBe(false)
  expect(body?.contains(acknowledge)).toBe(false)
  expect(body?.textContent).toContain('新的功能')
  expect(screen.getByText('2026 年 10 月 14 日')).toBeTruthy()
  expect(screen.getByText(zh.latest)).toBeTruthy()
  expect(screen.getByRole('heading', { name: latest.headline?.zh ?? '' })).toBeTruthy()
  expectGroupTone('新功能', 'success', 1)
  expectGroupTone('改进', 'neutral', 1)
  expect(screen.getByText('一项改进')).toBeTruthy()
  expect(screen.queryByText('1 项修复')).toBeNull()
  expect(screen.getByRole('heading', { name: zh.historyHeading })).toBeTruthy()
  expect(screen.getByText('2 项新增 · 1 项改进')).toBeTruthy()
  expect(screen.queryByText('2 项新增 · 1 项改进 · 0 项修复')).toBeNull()
  expect(screen.getByText('1 项新增 · 1 项修复')).toBeTruthy()
  expect(screen.queryByText('1 项新增 · 0 项改进 · 1 项修复')).toBeNull()
  expect(screen.getByRole('button', { name: '0draft' })).toBeTruthy()
  expect(screen.queryByText('0 项新增')).toBeNull()
  expect(history.textContent?.indexOf('2026 年 10 月 14 日'))
    .toBeLessThan(history.textContent?.indexOf('2026 年 10 月 7 日') ?? -1)
  expect(history.textContent?.indexOf('2026 年 10 月 7 日'))
    .toBeLessThan(history.textContent?.indexOf('2026 年 10 月 1 日') ?? -1)
  expect(history.textContent?.indexOf('2026 年 10 月 1 日'))
    .toBeLessThan(history.textContent?.indexOf('0draft') ?? -1)
  expect(screen.queryByText('更早的功能')).toBeNull()
  expect(screen.queryByText('中间功能一')).toBeNull()
  expect(screen.queryByText('未确认的功能')).toBeNull()
  const mark = css.mark
  const markOpen = css.markOpen
  if (mark === undefined || markOpen === undefined) throw new Error('release notes test: disclosure mark class missing')
  const middleRow = screen.getByRole('button', { name: /2026 年 10 月 7 日/ })
  expect(middleRow.querySelector(`.${mark}`)).toBeTruthy()
  expect(middleRow.querySelector(`.${markOpen}`)).toBeNull()
  fireEvent.click(middleRow)
  expect(middleRow.getAttribute('aria-expanded')).toBe('true')
  expect(middleRow.querySelector(`.${markOpen}`)).toBeTruthy()
  expect(middleRow.querySelector(`.${mark}`)).toBeNull()
  expect(screen.getByRole('heading', { name: middle.headline?.zh ?? '' })).toBeTruthy()
  expect(screen.getByText('中间功能一')).toBeTruthy()
  expect(screen.getByText('中间功能二')).toBeTruthy()
  expect(screen.getByText('中间改进')).toBeTruthy()
  expectGroupTone('新功能', 'success', 3)
  expectGroupTone('改进', 'neutral', 2)
  expect(screen.queryByText('更早的功能')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /2026 年 10 月 7 日/ }))
  expect(screen.queryByText('中间功能一')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /2026 年 10 月 1 日/ }))
  expect(screen.getByText('更早的功能')).toBeTruthy()
  expect(screen.getByText('只有中文的修复')).toBeTruthy()
  expectGroupTone('新功能', 'success', 2)
  expectGroupTone('修复', 'warning', 1)
  fireEvent.click(acknowledge)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-10-14')
  const stylesheet = readFileSync(resolve(import.meta.dirname, '../src/client/ReleaseNotes.module.css'), 'utf8')
  expect(stylesheet).toMatch(/\.historyContent\s*\{[^}]*overflow:\s*hidden;/)
  expect(stylesheet).toMatch(/\.historyContent > :last-child\s*\{[^}]*overflow:\s*auto;/)
  expect(stylesheet).toMatch(/\.mark\s*\{[^}]*border-width:\s*6px 5px 0;/)
  expect(stylesheet).toMatch(/\.markOpen\s*\{[^}]*border-width:\s*0 5px 6px;/)
  expect(stylesheet).toMatch(/\.group\s*\{[^}]*gap:\s*8px;/)
  expect(stylesheet).toMatch(/\.group \+ \.group\s*\{[^}]*margin-top:\s*14px;/)
  expect(stylesheet).toMatch(/\.groupTag\s*\{[^}]*align-self:\s*flex-start;/)
  expect(stylesheet).toMatch(/\.groupTag\s*\{[^}]*width:\s*fit-content;/)
})

it('shows the English changelog headline and collapsed counts', async () => {
  await mounted(false, [older, latest], 'en', async () => ({ scope: { kind: 'browser' }, prompt: false }))
  await act(async () => { await Promise.resolve() })
  fireEvent.click(screen.getByRole('button', { name: en.entry }))
  expect(dialog(en.historyTitle)).toBeTruthy()
  expect(screen.getByText('October 14, 2026')).toBeTruthy()
  expect(screen.getByText(en.latest)).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Sessions can move to another workspace' })).toBeTruthy()
  expectGroupTone(en['group.features'], 'success', 1)
  expectGroupTone(en['group.improvements'], 'neutral', 1)
  expect(screen.getByText('New feature')).toBeTruthy()
  expect(screen.getByText('1 added · 1 fixed')).toBeTruthy()
  expect(screen.queryByText(/0 improved/)).toBeNull()
  expect(screen.queryByText('Earlier feature')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /October 1, 2026/ }))
  expect(screen.getByText('Earlier feature')).toBeTruthy()
  expect(screen.getByText('只有中文的修复')).toBeTruthy()
  expectGroupTone(en['group.features'], 'success', 2)
  expectGroupTone(en['group.fixes'], 'warning', 1)
})

it('falls back to Chinese sentences and shows an empty changelog when nothing is confirmed', async () => {
  const english = await mounted(false, [older], 'en', async () => ({ scope: { kind: 'browser' }, prompt: true }))
  await waitFor(() => { expect(dialog('October 1, 2026 update')).toBeTruthy() })
  expectGroupTone(en['group.features'], 'success', 1)
  expectGroupTone(en['group.fixes'], 'warning', 1)
  expect(screen.getByText('只有中文的修复')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.acknowledge }))
  fireEvent.click(screen.getByRole('button', { name: en.entry }))
  expect(screen.getByText('October 1, 2026')).toBeTruthy()
  expect(screen.getByText(en.latest)).toBeTruthy()
  expectGroupTone(en['group.features'], 'success', 1)
  expectGroupTone(en['group.fixes'], 'warning', 1)
  expect(screen.getByText('Earlier feature')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: en.historyHeading })).toBeNull()
  expect(screen.getByRole('button', { name: en.acknowledge })).toBeTruthy()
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
  await waitFor(() => { expect(dialog('2026 年 10 月 14 日 更新')).toBeTruthy() })
  if (mode === 'acknowledge') fireEvent.click(screen.getByRole('button', { name: zh.acknowledge }))
  if (mode === 'escape') fireEvent.keyDown(document, { key: 'Escape' })
  if (mode === 'mask') {
    const mask = dialog('2026 年 10 月 14 日 更新').parentElement?.querySelector('[aria-hidden="true"]')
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
