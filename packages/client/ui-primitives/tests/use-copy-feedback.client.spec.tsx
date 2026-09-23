// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useCopyFeedback } from '@deepseek-ai/dsh-client-ui-primitives'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function CopyButton({ durationMs = 1000 }: { durationMs?: number }) {
  const { copied, onCopy } = useCopyFeedback('payload', durationMs)
  return <button type="button" onClick={onCopy}>{copied ? 'copied' : 'copy'}</button>
}

describe('useCopyFeedback', () => {
  it('suppresses repeated writes and holds success for the requested duration', async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<undefined>()
    const writeText = vi.fn(() => pending.promise)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = render(<CopyButton durationMs={1500} />)

    fireEvent.click(view.getByRole('button', { name: 'copy' }))
    fireEvent.click(view.getByRole('button', { name: 'copy' }))
    expect(writeText).toHaveBeenCalledTimes(1)

    await act(async () => {
      pending.resolve(undefined)
      await pending.promise
      await Promise.resolve()
    })
    expect(view.getByRole('button', { name: 'copied' })).toBeTruthy()

    fireEvent.click(view.getByRole('button', { name: 'copied' }))
    expect(writeText).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(1499) })
    expect(view.getByRole('button', { name: 'copied' })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(1) })
    expect(view.getByRole('button', { name: 'copy' })).toBeTruthy()
  })

  it('does not schedule success feedback when an in-flight write settles after unmount', async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<undefined>()
    const writeText = vi.fn(() => pending.promise)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const view = render(<CopyButton />)

    fireEvent.click(view.getByRole('button', { name: 'copy' }))
    view.unmount()
    await act(async () => {
      pending.resolve(undefined)
      await pending.promise
      await Promise.resolve()
    })

    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the success timer on unmount', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    const view = render(<CopyButton />)

    fireEvent.click(view.getByRole('button', { name: 'copy' }))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(view.getByRole('button', { name: 'copied' })).toBeTruthy()

    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
