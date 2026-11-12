import { expect, it } from 'vitest'
import { previewBootDocument } from '../preview-boot-phase.ts'

it('sets the shared boot marker to preparing without changing the loading copy', () => {
  const html = '<div data-dsh-boot-phase="loading"><span data-phase="loading">Loading</span></div>'
  expect(previewBootDocument(html)).toBe(
    '<div data-dsh-boot-phase="preparing"><span data-phase="loading">Loading</span></div>',
  )
  expect(previewBootDocument('<p>plain</p>')).toBe('<p>plain</p>')
})
