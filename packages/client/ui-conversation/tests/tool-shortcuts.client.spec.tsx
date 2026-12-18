// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComponentProps } from 'react'
import { ToolShortcutsNotice } from '../src/client/settings/ToolShortcutsNotice.tsx'
import { ToolShortcutsSection } from '../src/client/settings/ToolShortcutsSection.tsx'
import type { ComposerTool } from '../src/client/composer/tool-roster.ts'
import type { ToolPreferencesNotice, ToolPreferencesSnapshot } from '../src/client/composer/tool-preferences.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
afterEach(() => { vi.useRealTimers() })

const t = ((key: string, values?: Record<string, string>) => {
  let text = (en as Record<string, string>)[key] ?? key
  for (const [name, value] of Object.entries(values ?? {})) text = text.replace(`{${name}}`, value)
  return text
}) as ComponentProps<typeof ToolShortcutsSection>['t']

function tabFixture(
  snapshot: ToolPreferencesSnapshot = { ids: ['image2', 'removed-tool'], status: 'ready', writable: true, busy: false },
  tools: readonly ComposerTool[] = [
    { id: 'image2', label: 'Image 2' },
    { id: 'video2', label: 'Video' },
  ],
) {
  const preference = createSnapshotStore(snapshot)
  const roster = createSnapshotStore(tools)
  const setPinned = vi.fn()
  const reset = vi.fn()
  const props = {
    usePreference: bindSnapshotSelector(preference), useTools: bindSnapshotSelector(roster), setPinned, reset, t,
    renderSlot: () => null,
  } as ComponentProps<typeof ToolShortcutsSection>
  return { preference, roster, props, setPinned, reset }
}

it('renders the registered roster with intent-specific accessible switch names', () => {
  const { props } = tabFixture()
  render(<ToolShortcutsSection {...props} />)
  expect(screen.getByText(en['shortcuts.title'])).toBeTruthy()
  expect(screen.getByRole('switch', { name: 'Remove Image 2 from the composer' }).getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('switch', { name: 'Pin Video to the composer' }).getAttribute('aria-checked')).toBe('false')
  expect(screen.queryByText('removed-tool')).toBeNull()
})

it('renders injected preference rows above the shortcut toggles', () => {
  const { props } = tabFixture()
  render(<ToolShortcutsSection {...props} renderSlot={() => <div>Answer style</div>} />)
  expect(screen.getByRole('heading', { level: 2, name: en['shortcuts.title'] })).toBeTruthy()
  expect(screen.getByRole('heading', { level: 3, name: en['shortcuts.toolsTitle'] })).toBeTruthy()
  const injected = screen.getByText('Answer style')
  const toggle = screen.getByRole('switch', { name: 'Pin Video to the composer' })
  expect(injected.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('routes pin changes and restore-defaults clicks to the injected callbacks', () => {
  const { props, setPinned, reset } = tabFixture()
  render(<ToolShortcutsSection {...props} />)
  fireEvent.click(screen.getByRole('switch', { name: 'Pin Video to the composer' }))
  fireEvent.click(screen.getByRole('button', { name: en['shortcuts.restoreDefaults'] }))
  expect(setPinned).toHaveBeenCalledWith('video2', true)
  expect(reset).toHaveBeenCalledOnce()
})

it.each([
  ['loading', { ids: [], status: 'loading', writable: true, busy: false }],
  ['unavailable', { ids: [], status: 'unavailable', writable: true, busy: false }],
  ['read-only', { ids: [], status: 'ready', writable: false, busy: false }],
  ['busy', { ids: [], status: 'ready', writable: true, busy: true }],
] as const)('disables controls while settings are %s', (status, snapshot) => {
  const { props } = tabFixture(snapshot)
  render(<ToolShortcutsSection {...props} />)
  expect(screen.getByRole('switch', { name: 'Pin Image 2 to the composer' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: en['shortcuts.restoreDefaults'] }).hasAttribute('disabled')).toBe(true)
  if (status === 'loading') expect(screen.getByRole('status', { name: en['shortcuts.loading'] })).toBeTruthy()
  if (status === 'unavailable') expect(screen.getByRole('alert').textContent).toBe(en['shortcuts.unavailable'])
})

it('shows a composer-tool tag beside the settings name and leaves untagged tools unlabeled', () => {
  const { props } = tabFixture(undefined, [
    { id: 'image2', label: 'Image 2' },
    { id: 'video2', label: 'Video', tag: 'Beta' },
  ])
  render(<ToolShortcutsSection {...props} />)
  const video = screen.getByText('Video').closest('li')
  const image = screen.getByRole('switch', { name: 'Remove Image 2 from the composer' }).closest('li')
  if (video === null || image === null) throw new Error('expected a settings row for each tool')
  expect(within(video).getByText('Beta')).toBeTruthy()
  expect(within(image).queryByText('Beta')).toBeNull()
  expect(screen.getByRole('switch', { name: 'Pin Video to the composer' })).toBeTruthy()
})

it('shows the registered-tools empty state', () => {
  const { props } = tabFixture(undefined, [])
  render(<ToolShortcutsSection {...props} />)
  expect(screen.getByText(en['shortcuts.empty'])).toBeTruthy()
})

describe('ToolShortcutsNotice', () => {
  function renderNotice(value: ToolPreferencesNotice | null) {
    const notice = createSnapshotStore<ToolPreferencesNotice | null>(value)
    const clear = vi.fn()
    const props = {
      useNotice: bindSnapshotSelector(notice), clear, t,
    } as ComponentProps<typeof ToolShortcutsNotice>
    render(<ToolShortcutsNotice {...props} />)
    return clear
  }

  it('renders nothing when there is no save outcome', () => {
    renderNotice(null)
    expect(document.body.textContent).toBe('')
  })

  it('announces saved changes politely from the shell overlay', () => {
    renderNotice({ sequence: 1, kind: 'saved' })
    expect(screen.getByRole('status').textContent).toBe(en['shortcuts.saved'])
  })

  it('announces failures as alerts and clears by the toast sequence', async () => {
    vi.useFakeTimers()
    const clear = renderNotice({ sequence: 2, kind: 'failed' })
    expect(screen.getByRole('alert').textContent).toBe(en['shortcuts.failed'])
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(clear).toHaveBeenCalledWith(2)
  })
})

it('shows only mounted pins, allows unpinning in preview and excludes focused tools', () => {
  const { props, setPinned } = tabFixture(undefined, [
    { id: 'image2', label: 'Image 2' }, { id: 'inventory', label: 'Inventory', focusedOnly: true },
  ])
  render(<ToolShortcutsSection {...props} />)
  expect(screen.queryByText('Inventory')).toBeNull()
  expect(screen.getByText('1 pinned')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove Image 2 from the composer' }))
  expect(setPinned).toHaveBeenCalledWith('image2', false)
})

it('restores the two conversation features and pins without changing answer style', async () => {
  const { props, reset } = tabFixture()
  const change = vi.fn().mockResolvedValue('applied')
  const features = {
    read: vi.fn().mockResolvedValue([
      { name: '@deepseek-ai/dsh-timeline', enabled: true },
      { name: '@deepseek-ai/dsh-experimental-session-titles-bundle', enabled: false },
    ]),
    change, preview: vi.fn(),
  }
  render(<ToolShortcutsSection {...props} features={features} />)
  const timeline = await screen.findByRole('switch', { name: en['shortcuts.timeline'] })
  expect(timeline.getAttribute('aria-checked')).toBe('true')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['shortcuts.restoreDefaults'] })) })
  expect(change.mock.calls).toEqual([['timeline', false], ['titles', true]])
  expect(reset).toHaveBeenCalledOnce()
})
