// @vitest-environment jsdom
/** The latest confirmed note opens once per browser and account; settings lists the rest. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject } from '../src/client/index.ts'
import { en, zh } from '../src/client/locales.ts'
import { releaseDemos, type DemoAccess, type DemoPage } from '../src/client/demos.ts'
import { bundledDemos } from '../src/notes/release-demos.ts'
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

async function mounted(plugin: boolean, notes: readonly ReleaseNote[] = [], language: 'zh' | 'en' = 'zh', prepare?: ReleaseNotesInjected['prepare'], demos?: DemoAccess) {
  const runtime = await SlotTestRuntime.create()
  runtimes.push(runtime)
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale(language)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({
    'shell.overlay': { kind: 'list', scope: 'root' },
    'settings.general.group.updates.item': { kind: 'list', scope: 'root' },
  })
  if (plugin) {
    await runtime.mount({ inject: [...inject], apply })
  } else {
    locale.register('release-notes', { zh, en })
    const store = createReleaseNotesStore()
    const active = createSnapshotStore(language)
    const injected = (): ReleaseNotesInjected => ({
      notes,
      ...demos === undefined ? {} : { demos },
      prepare: prepare ?? (async () => ({ scope: { kind: 'browser' }, prompt: true })),
      remember: (scope, id) => { writeSeen(localStorage, scope, id) },
      hooks: { language: active },
    })
    runtime.slots.register({
      name: 'shell.overlay', id: 'release-notes', locale: 'release-notes', store, inject: injected,
    }, ReleaseNotesOverlay)
    runtime.slots.register({
      name: 'settings.general.group.updates.item', id: 'release-notes', order: 102, locale: 'release-notes', store, inject: injected,
    }, ReleaseNotesRow)
  }
  runtime.renderSlot('shell.overlay', {})
  runtime.renderSlot('settings.general.group.updates.item', {})
  return { runtime, locale }
}

const firstPage: DemoPage = {
  id: 'product', title: { zh: '商品套图', en: 'Product images' }, summary: { zh: '从模板开始' },
  video: 'clip.mp4', poster: 'cover.webp', action: { kind: 'open' },
}
const secondPage: DemoPage = {
  id: 'more', title: { zh: '更多布局' }, summary: { zh: '预览排版' }, video: 'more.webm', poster: 'more.jpg',
}

it('pages manually, keeps actions on failure and replays a closed release from history', async () => {
  const releases = releaseDemos([{ date: latest.id, mode: 'card', pages: [firstPage, secondPage] }])
  const launch = vi.fn(async () => {})
  await mounted(false, [latest, older], 'zh', undefined, { releases, available: async () => true, launch })
  await screen.findByRole('complementary')
  const video = document.querySelector('video')
  if (!video) throw new Error('Missing video')
  expect(video.getAttribute('src')).toBe('./release-media/2026-10-14/product/clip.mp4')
  expect(video.loop).toBe(true)
  fireEvent.ended(video)
  expect(screen.getByText('1 / 2')).toBeTruthy()
  fireEvent.error(video)
  expect(await screen.findByRole('button', { name: zh.tryNow })).toBeTruthy()
  fireEvent.error(screen.getByRole('img'))
  expect(screen.queryByRole('img')).toBeNull()
  fireEvent.click(screen.getByText(zh.retry))
  expect(document.querySelectorAll('video')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: zh.next }))
  expect(screen.getByText('更多布局')).toBeTruthy()
  expect(screen.queryByText(zh.tryNow)).toBeNull()
  expect(document.querySelectorAll('video')).toHaveLength(1)
  fireEvent.click(screen.getByText(zh.enlarge))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByText('2 / 2')).toBeTruthy()
  expect(localStorage.length).toBe(0)
  fireEvent.click(screen.getByText(zh.all))
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBeNull()
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByText('2 / 2')).toBeTruthy()
  fireEvent.keyDown(screen.getByText('2 / 2'), { key: 'Escape' })
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.close }))
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe(latest.id)
  expect(document.querySelector('video')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: zh.entry }))
  fireEvent.click(screen.getByRole('button', { name: firstPage.title.zh }))
  fireEvent.click(await screen.findByText(zh.tryNow))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(launch).toHaveBeenCalledWith({ kind: 'open' }, expect.any(AbortSignal))
})

it('expands a card stack and selects another demo without marking it seen', async () => {
  const releases = releaseDemos([{ date: latest.id, mode: 'card', pages: [firstPage, secondPage] }])
  await mounted(false, [latest], 'zh', undefined, { releases, available: async () => false, launch: vi.fn() })
  const card = await screen.findByRole('complementary')
  const expand = screen.getByRole('button', { name: /全部演示.*2/ })
  expect(expand.getAttribute('aria-expanded')).toBe('false')
  expect(card.querySelectorAll('video')).toHaveLength(1)
  fireEvent.click(expand)
  expect(screen.getByRole('button', { name: zh.collapseDemos })).toBeTruthy()
  fireEvent.keyDown(expand, { key: 'Escape' })
  expect(expand.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(expand)
  fireEvent.click(screen.getByRole('button', { name: secondPage.title.zh }))
  expect(expand.getAttribute('aria-expanded')).toBe('false')
  expect(card.querySelector('video')?.getAttribute('src')).toContain('more.webm')
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBeNull()
})

it('keeps the single video card free of stack controls', async () => {
  const releases = releaseDemos([{ date: latest.id, mode: 'card', pages: [firstPage] }])
  await mounted(false, [latest], 'zh', undefined, { releases, available: async () => false, launch: vi.fn() })
  const card = await screen.findByRole('complementary')
  expect(card.querySelector('video')?.autoplay).toBe(true)
  expect(screen.queryByRole('button', { name: /全部演示/ })).toBeNull()
  expect(screen.queryByRole('button', { name: zh.next })).toBeNull()
})

it('keeps the card and selected page after launching and viewing history', async () => {
  const releases = releaseDemos([{ date: latest.id, mode: 'card', pages: [firstPage, { ...secondPage, action: { kind: 'open' } }] }])
  const launch = vi.fn(async () => {})
  await mounted(false, [latest, older], 'zh', undefined, { releases, available: async () => true, launch })
  const card = await screen.findByRole('complementary')
  fireEvent.click(screen.getByRole('button', { name: zh.next }))
  fireEvent.click(await screen.findByText(zh.tryNow))
  await waitFor(() => { expect(launch).toHaveBeenCalledTimes(1) })
  await waitFor(() => {
    const all = screen.getByRole('button', { name: zh.all })
    if (!(all instanceof HTMLButtonElement)) throw new Error('release notes test: all-updates control is not a button')
    expect(all.disabled).toBe(false)
  })
  fireEvent.click(await screen.findByText(zh.tryNow))
  await waitFor(() => { expect(launch).toHaveBeenCalledTimes(2) })
  expect(screen.getByRole('complementary')).toBe(card)
  const video = card.querySelector('video')
  fireEvent.click(screen.getByText(zh.all))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByText('2 / 2')).toBeTruthy()
  expect(card.querySelector('video')).toBe(video)
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBeNull()
  fireEvent.click(within(card).getByRole('button', { name: zh.close }))
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe(latest.id)
})

it('keeps a single-page dialog usable when an action fails', async () => {
  const releases = releaseDemos([{ date: latest.id, mode: 'dialog', pages: [firstPage] }])
  const launch = vi.fn().mockRejectedValue(new Error('Unavailable'))
  await mounted(false, [latest], 'en', undefined, { releases, available: async () => true, launch })
  await screen.findByText('Product images')
  expect(screen.queryByRole('button', { name: en.next })).toBeNull()
  fireEvent.click(await screen.findByText(en.tryNow))
  await screen.findByRole('alert')
  expect(localStorage.length).toBe(0)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe(latest.id)
})

it('replays older GIFs on demand without writing the latest seen date', async () => {
  const releases = releaseDemos([{ date: older.id, mode: 'card', pages: [{ ...firstPage, video: 'loop.gif' }] }])
  const prepare = async () => ({ scope: { kind: 'browser' as const }, prompt: false })
  await mounted(false, [latest, older], 'en', prepare, { releases, available: async () => false, launch: vi.fn() })
  fireEvent.click(screen.getByText(en.entry))
  fireEvent.click(screen.getByText('October 1, 2026'))
  expect(screen.queryByRole('img')).toBeNull()
  fireEvent.click(screen.getByText(en.watch))
  expect(screen.queryByText(en.tryNow)).toBeNull()
  expect(screen.getByRole('img').getAttribute('src')).toContain('loop.gif')
  fireEvent.click(screen.getByText(en.pause))
  expect(screen.getByRole('img').getAttribute('src')).toContain('cover.webp')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(dialog(en.historyTitle)).toBeTruthy()
  expect(localStorage.length).toBe(0)
})

it('does not consult Web presentations in the desktop renderer', async () => {
  const lookup = vi.spyOn(bundledDemos, 'get')
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }))
  document.documentElement.dataset.platform = 'win32'
  try {
    await mounted(true)
    await screen.findByRole('dialog')
    expect(lookup).not.toHaveBeenCalled()
    expect(document.querySelector('video')).toBeNull()
  } finally {
    delete document.documentElement.dataset.platform
  }
})

it('resolves an example image beside its video and rejects a foreign example URL', () => {
  const action = { kind: 'example' as const, templateId: 'basic', imageUrl: 'sample.jpg', parameters: { size: 'L' } }
  const releases = releaseDemos([{ date: latest.id, mode: 'card', pages: [{ ...firstPage, action }] }])
  expect(releases.get(latest.id)?.pages[0].action).toEqual({
    ...action, imageUrl: './release-media/2026-10-14/product/sample.jpg',
  })
  expect(() => releaseDemos([{ date: latest.id, mode: 'card', pages: [
    { ...firstPage, action: { ...action, imageUrl: '//other.invalid/sample.jpg' } },
  ] }])).toThrow()
})

it('rejects duplicate features, non-local assets and asset traversal', () => {
  for (const bad of [{ id: '..' }, { video: 'https://invalid.example/clip.mp4' }, { poster: '../poster.png' }]) {
    expect(() => releaseDemos([{ date: latest.id, mode: 'card', pages: [{ ...firstPage, ...bad }] }])).toThrow()
  }
  expect(() => releaseDemos([{ date: latest.id, mode: 'card', pages: [firstPage, firstPage] }])).toThrow()
})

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
  await waitFor(() => { expect(dialog('2026 年 12 月 17 日 更新')).toBeTruthy() })
  expectGroupTone('新功能', 'success', 1)
  expectGroupTone('修复', 'warning', 1)
  expect(screen.queryAllByText('改进')).toHaveLength(0)
  const groupTag = css.groupTag
  if (groupTag === undefined) throw new Error('release notes test: groupTag class missing')
  expect(screen.getByText('修复').classList.contains(groupTag)).toBe(true)
  expect(screen.getByText('图片生成：新增爆款主图工作台')).toBeTruthy()
  expect(screen.getByText('图片生成：修复生成张数与选择不符')).toBeTruthy()
  first.locale.setLocale('en')
  await waitFor(() => { expect(dialog('December 17, 2026 update')).toBeTruthy() })
  expect(screen.getByText('图片生成：新增爆款主图工作台')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.acknowledge }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-12-17')
  await mounted(true)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-12-17')

  vi.mocked(fetch).mockResolvedValue(Response.json({ name: '李', displayName: '李', console: false }))
  await mounted(true)
  await waitFor(() => { expect(dialog('2026 年 12 月 17 日 更新')).toBeTruthy() })
  fireEvent.click(screen.getByRole('button', { name: zh.acknowledge }))
  expect(localStorage.getItem(seenStorageKey({ kind: 'account', name: '李' }))).toBe('2026-12-17')
  expect(localStorage.getItem(RELEASE_NOTES_BROWSER_SEEN_KEY)).toBe('2026-12-17')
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
  expectGroupTone('新功能', 'success', 2)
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
  expect(runtime.slots.entries('settings.general.group.updates.item')).toHaveLength(0)
})
