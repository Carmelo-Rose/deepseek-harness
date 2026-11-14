// @vitest-environment jsdom
import { useEffect } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComponentProps } from 'react'
import type { ComposerToolOwnerProps } from '../src/client/contract/slots.ts'
import { starterActivations } from '../src/client/composer/starter-activations.ts'
import { zh } from '../src/client/locales.ts'
import { ComposerTools } from '../src/client/skeleton/ComposerTools.tsx'
import { HeroStarters, heroStarterSession } from '../src/client/skeleton/HeroStarters.tsx'

vi.mock('../src/client/skeleton/tool-shortcuts-layout.ts', () => ({
  observeToolShortcuts: () => () => undefined,
}))

const SID = 'home-session' as SessionId
const t = makeTranslate(zh)

afterEach(() => {
  starterActivations.forget(SID)
  cleanup()
})

it('lists loaded business tasks and runs the chip activation', () => {
  const image = vi.fn()
  const inventory = vi.fn()
  const logo = vi.fn()
  const compliance = vi.fn()
  starterActivations.register(SID, 'image2', image)
  starterActivations.register(SID, 'inventory-reconciliation', inventory)
  starterActivations.register(SID, 'logo-removal', logo)
  starterActivations.register(SID, 'product-compliance', compliance)
  render(<HeroStarters sessionId={SID} toolFocus={null} t={t} />)
  expect(screen.getByRole('group', { name: '你可以做这些' }).querySelectorAll('button')).toHaveLength(4)
  expect(screen.queryByRole('button', { name: /生成商品视频/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /生成商品主图/ }))
  expect(image).toHaveBeenCalledTimes(1)
  expect(inventory).not.toHaveBeenCalled()
})

it('hides a task whose plugin has not registered and hides the group once a tool is focused', () => {
  starterActivations.register(SID, 'image2', () => undefined)
  const view = render(<HeroStarters sessionId={SID} toolFocus={null} t={t} />)
  expect(screen.queryByRole('button', { name: /检查商品图违禁词/ })).toBeNull()
  expect(screen.getByRole('button', { name: /生成商品主图/ })).toBeTruthy()
  view.rerender(<HeroStarters sessionId={SID} toolFocus="image2" t={t} />)
  expect(screen.queryByRole('group')).toBeNull()
})

it('keeps a newer chip activation when an older registration is disposed', () => {
  const first = vi.fn()
  const release = starterActivations.register(SID, 'image2', first)
  const second = vi.fn()
  starterActivations.register(SID, 'image2', second)
  const ids = starterActivations.idsFor(SID)
  const before = ids.getSnapshot()
  release()
  expect(ids.getSnapshot()).toBe(before)
  starterActivations.invoke(SID, 'image2')
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledTimes(1)
})

it('shows a card after the composer tool registers its chip activation', () => {
  const activate = vi.fn()
  function Chip({ registerActivation }: { registerActivation: ComposerToolOwnerProps['registerActivation'] }) {
    useEffect(() => registerActivation(activate), [registerActivation])
    return <button type="button">chip</button>
  }
  const tools = createSnapshotStore([{ id: 'image2', label: '图片生成' }])
  const preference = createSnapshotStore({ ids: ['image2'], status: 'ready' as const, writable: true, busy: false })
  const renderSlot = ((_key: string, owner: ComposerToolOwnerProps) => (
    <Chip registerActivation={owner.registerActivation} />
  )) as ComponentProps<typeof ComposerTools>['renderSlot']
  const props = {
    sessionId: SID,
    renderSlot,
    pickAttachments: vi.fn(),
    useTools: bindSnapshotSelector(tools),
    usePreference: bindSnapshotSelector(preference),
    useToolFocus: bindSnapshotSelector(createSnapshotStore<string | null>(null)),
    t,
  } as ComponentProps<typeof ComposerTools>
  render(<>
    <ComposerTools {...props} />
    <HeroStarters sessionId={SID} toolFocus={null} t={t} />
  </>)
  fireEvent.click(screen.getByRole('button', { name: /生成商品主图/ }))
  expect(activate).toHaveBeenCalledTimes(1)
})

it('limits the home to a real session that is not embedded', () => {
  expect(heroStarterSession(true, 'main', SID)).toBe(SID)
  expect(heroStarterSession(false, 'main', SID)).toBeUndefined()
  expect(heroStarterSession(true, 'embedded', SID)).toBeUndefined()
  expect(heroStarterSession(true, 'main', undefined)).toBeUndefined()
})
