import type { MarkdownLabels } from './MarkdownText.tsx'

type MarkdownLabelKey =
  | 'copy'
  | 'copied'
  | 'codeBlock.title'
  | 'codeBlock.wrap'
  | 'codeBlock.unwrap'
  | 'markdown.footnotes'
  | 'markdown.imageOpen'
  | 'markdown.imageOpenNamed'
  | 'markdown.imagePreview'
  | 'markdown.imageClosePreview'

type MarkdownLabelTranslate = (key: MarkdownLabelKey, params?: Record<string, unknown>) => string

/**
 * Map the shared Markdown locale keys into the labels required by MarkdownText.
 * @param t - Caller-owned locale translator for the shared Markdown keys.
 * @returns Complete copy labels for Markdown rendering and image previews.
 */
export function markdownLabels(t: MarkdownLabelTranslate): MarkdownLabels {
  return {
    code: {
      copyLabel: t('copy'),
      copiedLabel: t('copied'),
      toolbarLabels: { codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap') },
    },
    footnotes: t('markdown.footnotes'),
    image: {
      open: t('markdown.imageOpen'),
      openNamed: label => t('markdown.imageOpenNamed', { label }),
      lightbox: {
        dialog: t('markdown.imagePreview'),
        close: t('markdown.imageClosePreview'),
      },
    },
  }
}
