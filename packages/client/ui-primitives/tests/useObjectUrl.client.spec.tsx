// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useObjectUrl } from '../src/client/useObjectUrl.ts'

const createObjectURL = vi.fn<(file: File) => string>()
const revokeObjectURL = vi.fn<(url: string) => void>()
beforeEach(() => {
  let serial = 0
  createObjectURL.mockReset().mockImplementation(() => `blob:mock/${++serial}`)
  revokeObjectURL.mockReset()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL })
})
afterEach(() => { cleanup() })

it('creates one URL for the file and revokes it on unmount', () => {
  const file = new File(['x'], 'a.png')
  const { result, unmount } = renderHook(() => useObjectUrl(file))
  expect(result.current).toBe('blob:mock/1')
  expect(createObjectURL).toHaveBeenCalledWith(file)
  unmount()
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock/1')
})

it('revokes the previous URL when the file changes', () => {
  const first = new File(['x'], 'a.png')
  const second = new File(['y'], 'b.png')
  const { result, rerender } = renderHook(({ file }) => useObjectUrl(file), { initialProps: { file: first } })
  expect(result.current).toBe('blob:mock/1')
  rerender({ file: second })
  expect(result.current).toBe('blob:mock/2')
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock/1')
  expect(revokeObjectURL).not.toHaveBeenCalledWith('blob:mock/2')
})
