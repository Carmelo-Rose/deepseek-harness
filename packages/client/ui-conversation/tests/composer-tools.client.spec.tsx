// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCallback, useEffect } from 'react'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ComponentProps } from 'react'
import type { ComposerToolOwnerProps } from '../src/client/contract/slots.ts'
import type { ComposerTool } from '../src/client/composer/tool-roster.ts'
import type { ToolPreferencesSnapshot } from '../src/client/composer/tool-preferences.ts'
import { ComposerTools } from '../src/client/skeleton/ComposerTools.tsx'

const layout = vi.hoisted(() => ({
  visible: [] as readonly string[],
  update: undefined as ((ids: readonly string[]) => void) | undefined,
}))

vi.mock('../src/client/skeleton/tool-shortcuts-layout.ts', () => ({
  observeToolShortcuts: (row: HTMLElement, publish: (ids: readonly string[]) => void) => {
    const update = (ids: readonly string[]): void => {
      const entries = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-tool-id]'))
      for (const entry of entries) {
        entry.hidden = !ids.includes(entry.dataset.toolId ?? '')
        entry.inert = entry.hidden
      }
      const more = row.querySelector<HTMLElement>(':scope > [data-tools-more]')
      if (more !== null) more.hidden = ids.length === entries.length
      publish(ids)
    }
    layout.update = update
    update(layout.visible)
    return () => { if (layout.update === update) layout.update = undefined }
  },
}))

afterEach(() => {
  cleanup()
  layout.visible = []
  layout.update = undefined
})

type MountCounts = Map<string, { mounts: number; active: number }>

function Chip({ id, registerActivation, activate, counts }: {
  id: string
  registerActivation: ComposerToolOwnerProps['registerActivation']
  activate: (id: string) => void
  counts: MountCounts
}) {
  const onActivate = useCallback(() => { activate(id) }, [activate, id])
  useEffect(() => registerActivation(onActivate), [onActivate, registerActivation])
  useEffect(() => {
    const current = counts.get(id) ?? { mounts: 0, active: 0 }
    current.mounts += 1
    current.active += 1
    counts.set(id, current)
    return () => { current.active -= 1 }
  }, [counts, id])
  return <button type="button" data-chip={id} onClick={onActivate}>{id} chip</button>
}

function fixture(roster: readonly ComposerTool[] = [
  { id: 'alpha', label: 'Alpha' },
  { id: 'beta', label: 'Beta' },
]) {
  const tools = createSnapshotStore(roster)
  const preference = createSnapshotStore<ToolPreferencesSnapshot>({
    ids: ['alpha', 'beta'], status: 'ready', writable: true, busy: false,
  })
  const focus = createSnapshotStore<string | null>(null)
  const activate = vi.fn<(id: string) => void>()
  const counts: MountCounts = new Map()
  const renderSlot = ((_key: string, owner: ComposerToolOwnerProps, options?: { only?: string }) => {
    const id = options?.only
    if (id === undefined) throw new Error('Expected a scoped composer tool id')
    return <Chip id={id} registerActivation={owner.registerActivation} activate={activate} counts={counts} />
  }) as ComponentProps<typeof ComposerTools>['renderSlot']
  const props = {
    renderSlot,
    pickAttachments: vi.fn<ComposerToolOwnerProps['pickAttachments']>(),
    useTools: bindSnapshotSelector(tools),
    usePreference: bindSnapshotSelector(preference),
    useToolFocus: bindSnapshotSelector(focus),
    t: ((key: string) => key) as ComponentProps<typeof ComposerTools>['t'],
  } as ComponentProps<typeof ComposerTools>
  return { props, activate, counts, focus }
}

it('uses the chip activation registered for More and the chip button', () => {
  layout.visible = ['alpha', 'beta']
  const { props, activate } = fixture()
  render(<ComposerTools {...props} />)

  fireEvent.click(screen.getByRole('button', { name: 'beta chip' }))
  act(() => { layout.update?.(['alpha']) })
  fireEvent.click(screen.getByRole('button', { name: 'shortcuts.more' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Beta' }))

  expect(activate.mock.calls).toEqual([['beta'], ['beta']])
})

it('keeps one mounted chip instance while it moves into and out of overflow', () => {
  layout.visible = ['alpha', 'beta']
  const { props, counts } = fixture()
  const view = render(<ComposerTools {...props} />)
  expect(counts.get('beta')).toEqual({ mounts: 1, active: 1 })

  act(() => { layout.update?.(['alpha']) })
  expect(view.container.querySelector('[data-tool-id="beta"]')?.hasAttribute('hidden')).toBe(true)
  expect(counts.get('beta')).toEqual({ mounts: 1, active: 1 })

  act(() => { layout.update?.(['alpha', 'beta']) })
  expect(view.container.querySelector('[data-tool-id="beta"]')?.hasAttribute('hidden')).toBe(false)
  expect(counts.get('beta')).toEqual({ mounts: 1, active: 1 })
})

it('does not reopen More when width returns to overflow after all chips fit', () => {
  layout.visible = ['alpha']
  const { props } = fixture()
  const view = render(<ComposerTools {...props} />)

  fireEvent.click(screen.getByRole('button', { name: 'shortcuts.more' }))
  expect(screen.getByRole('menuitem', { name: 'Beta' })).toBeTruthy()

  act(() => { layout.update?.(['alpha', 'beta']) })
  expect(view.container.querySelector('[data-tools-more]')?.hasAttribute('hidden')).toBe(true)
  act(() => { layout.update?.(['alpha']) })
  expect(view.container.querySelector('[data-tools-more]')?.hasAttribute('hidden')).toBe(false)
  expect(screen.queryByRole('menuitem', { name: 'Beta' })).toBeNull()
})

it('shows a composer-tool tag in More and leaves untagged tools unlabeled', () => {
  layout.visible = []
  const { props } = fixture([
    { id: 'alpha', label: 'Alpha' },
    { id: 'beta', label: 'Beta', tag: '实验' },
  ])
  render(<ComposerTools {...props} />)

  fireEvent.click(screen.getByRole('button', { name: 'shortcuts.more' }))
  const beta = screen.getByRole('menuitem', { name: 'Beta' })
  const alpha = screen.getByRole('menuitem', { name: 'Alpha' })
  expect(within(beta).getByText('实验')).toBeTruthy()
  expect(within(alpha).queryByText('实验')).toBeNull()
})

it('mounts focused-only tools when selected and never offers them from More', () => {
  const { props, focus } = fixture([
    { id: 'alpha', label: 'Alpha' },
    { id: 'beta', label: 'Beta', focusedOnly: true },
  ])
  const view = render(<ComposerTools {...props} />)
  expect(view.container.querySelector('[data-tool-id="beta"]')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'shortcuts.more' }))
  expect(screen.getByRole('menuitem', { name: 'Alpha' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: 'Beta' })).toBeNull()

  layout.visible = ['beta']
  act(() => { focus.set('beta') })
  expect(screen.getByRole('button', { name: 'beta chip' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: 'Beta' })).toBeNull()
})
