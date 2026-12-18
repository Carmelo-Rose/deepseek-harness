// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { type ComponentProps, useSyncExternalStore } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { RESTART_RECOVERED_MS, RESTART_SLOW_AFTER_MS, RestartBanner } from '../src/client/RestartBanner.tsx'
import { zh } from '../src/client/locales.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

type SettingsTranslate = PropsLocale<'settings'>['t']
const t: SettingsTranslate = key => (zh as Readonly<Record<string, string>>)[key] ?? key

function fixture(initial: ConnectionState | undefined = 'connected') {
  let state: ConnectionState | undefined = initial
  const listeners = new Set<() => void>()
  const reconnect = vi.fn()
  function useConnectionState<T>(select: (value: ConnectionState | undefined) => T): T {
    return select(useSyncExternalStore(
      (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      () => state,
    ))
  }
  const props: Pick<ComponentProps<typeof RestartBanner>, 'useConnectionState' | 'reconnect' | 't'> =
    { useConnectionState, reconnect, t }
  const view = render(<RestartBanner {...props as ComponentProps<typeof RestartBanner>} />)
  return {
    view,
    reconnect,
    set: (next: ConnectionState | undefined) => {
      act(() => {
        state = next
        for (const listener of [...listeners]) listener()
      })
    },
    tick: (ms: number) => { act(() => { vi.advanceTimersByTime(ms) }) },
  }
}

it('stays out of the way while connected, retrying, offline or before the first outcome', () => {
  const f = fixture(undefined)
  for (const state of ['connected', 'connecting', 'disconnected'] as const) {
    f.set(state)
    expect(f.view.container.innerHTML).toBe('')
  }
})

it('announces a planned update with a progress cue while the Host restarts', () => {
  const f = fixture()
  f.set('restarting')
  const banner = screen.getByRole('status')
  expect(banner.textContent).toContain(zh['restart.title'])
  expect(banner.textContent).toContain(zh['restart.detail'])
  expect(banner.getAttribute('data-phase')).toBe('restarting')
  expect(screen.queryByRole('button')).toBeNull()
})

it('stops promising a short wait after a minute and offers an immediate retry', () => {
  const f = fixture()
  f.set('restarting')
  f.tick(RESTART_SLOW_AFTER_MS - 1)
  expect(screen.getByRole('status').getAttribute('data-phase')).toBe('restarting')
  f.tick(1)
  const banner = screen.getByRole('status')
  expect(banner.getAttribute('data-phase')).toBe('slow')
  expect(banner.textContent).toContain(zh['restart.slowTitle'])
  fireEvent.click(screen.getByRole('button', { name: zh['restart.retry'] }))
  expect(f.reconnect).toHaveBeenCalledOnce()
})

it('restarts the one-minute clock when the banner is shown again', () => {
  const f = fixture()
  f.set('restarting')
  f.tick(RESTART_SLOW_AFTER_MS)
  f.set('connected')
  f.set('restarting')
  expect(screen.getByRole('status').getAttribute('data-phase')).toBe('restarting')
  f.tick(RESTART_SLOW_AFTER_MS - 1)
  expect(screen.getByRole('status').getAttribute('data-phase')).toBe('restarting')
})

it('confirms recovery, then fades the banner out', () => {
  const f = fixture()
  f.set('restarting')
  f.set('connected')
  const banner = screen.getByRole('status')
  expect(banner.getAttribute('data-phase')).toBe('recovered')
  expect(banner.textContent).toBe(zh['restart.recovered'])
  f.tick(RESTART_RECOVERED_MS)
  expect(screen.getByRole('status').getAttribute('data-leaving')).toBe('true')
  f.tick(200)
  expect(f.view.container.innerHTML).toBe('')
})

it('does not claim an update finished after a loss that was never announced', () => {
  const f = fixture()
  f.set('connecting')
  f.set('connected')
  expect(f.view.container.innerHTML).toBe('')
})

it('replaces the recovery confirmation when another restart begins', () => {
  const f = fixture()
  f.set('restarting')
  f.set('connected')
  f.tick(RESTART_RECOVERED_MS)
  f.set('restarting')
  const banner = screen.getByRole('status')
  expect(banner.getAttribute('data-phase')).toBe('restarting')
  expect(banner.hasAttribute('data-leaving')).toBe(false)
  f.tick(1_000)
  expect(screen.getByRole('status').getAttribute('data-phase')).toBe('restarting')
})

it('keeps the restart mark through a brief offline spell so recovery is still confirmed', () => {
  const f = fixture()
  f.set('restarting')
  f.set('disconnected')
  expect(f.view.container.innerHTML).toBe('')
  f.set('restarting')
  f.set('connected')
  expect(screen.getByRole('status').getAttribute('data-phase')).toBe('recovered')
})
