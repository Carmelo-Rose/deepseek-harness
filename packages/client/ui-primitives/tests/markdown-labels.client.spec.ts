import { describe, expect, it } from 'vitest'
import { markdownLabels } from '../src/client/markdown/labels.ts'

describe('markdownLabels', () => {
  it('maps caller locale keys to MarkdownText labels and defers named-image translation', () => {
    const calls: [string, Record<string, unknown> | undefined][] = []
    const labels = markdownLabels((key, params) => {
      calls.push([key, params])
      return key === 'markdown.imageOpenNamed' ? String(params?.label) : key
    })

    expect(labels.code).toEqual({
      copyLabel: 'copy',
      copiedLabel: 'copied',
      toolbarLabels: {
        codeLabel: 'codeBlock.title',
        wrapLabel: 'codeBlock.wrap',
        unwrapLabel: 'codeBlock.unwrap',
      },
    })
    expect(labels.footnotes).toBe('markdown.footnotes')
    expect(labels.image?.open).toBe('markdown.imageOpen')
    expect(labels.image?.lightbox).toEqual({
      dialog: 'markdown.imagePreview',
      close: 'markdown.imageClosePreview',
    })
    expect(labels.image?.openNamed('photo.png')).toBe('photo.png')
    expect(calls).toContainEqual(['markdown.imageOpenNamed', { label: 'photo.png' }])
  })
})
