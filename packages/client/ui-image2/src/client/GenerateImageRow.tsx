// generate_image toolview: a prompt-titled batch row (icon + status) whose
// settled body is the selectable result gallery.

import { useCallback } from 'react'
import { IconInspectOutlineRegular, IconSparkleRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { BatchPromptHeader } from './BatchPromptHeader.tsx'
import { ImageGallery } from './ImageGallery.tsx'
import { image2ImageAlt } from './history-view.ts'
import { galleryOf, type GeneratedImage } from './meta.ts'
import { image2Template, image2TemplateIdForPrompt } from './templates.ts'
import type { GenerateImageFace } from './slots.ts'
import css from './GenerateImageRow.module.css'

/** Full generate_image row props: the keyed toolview shares plus the image face. */
export type GenerateImageRowProps = ToolCallViewProps
  & InjectFace<GenerateImageFace>
  & PropsLocale<'image2'>

/**
 * Prompt text from complete arguments; partial JSON remains inspectable.
 * Well-formed JSON without a non-empty `prompt` yields `''` so the batch
 * header falls back to its localized title instead of showing raw `{}`.
 */
function promptText(argsRaw: string): string {
  try {
    const parsed = JSON.parse(argsRaw) as { prompt?: unknown }
    if (typeof parsed.prompt === 'string' && parsed.prompt !== '') {
      return parsed.prompt
    }
    return ''
  } catch {
    // Non-JSON args (mid-stream truncation): fall through to the raw string.
  }
  const newline = argsRaw.indexOf('\n')
  return newline === -1 ? argsRaw : argsRaw.slice(0, newline)
}

/** Reading of the status pill derived from the call state and slot outcomes. */
type RowReading = 'running' | 'ok' | 'partial' | 'failed' | 'error' | 'stopped'

/**
 * Render one `generate_image` call: the summary row plus, once settled, the
 * committed-image gallery and failed-slot list.
 * @param props - Tool call lifecycle data, the image resolver face, and the image2 locale seat.
 * @returns The generate_image tool row.
 */
export function GenerateImageRow({
  toolName, block, inspect, loadImage, useAsReference, t,
}: GenerateImageRowProps) {
  const running = !('kind' in block)
  const gallery = galleryOf(block)
  const stopped = !running && block.error?.code === 'interrupted'
  const reading: RowReading = running ? 'running'
    : stopped ? 'stopped'
      : block.isError ? 'error'
        : gallery === null ? 'ok'
          : gallery.images.length === 0 ? 'failed'
            : gallery.failedSlots.length > 0 ? 'partial'
              : 'ok'
  const argsRaw = running ? block.phase === 'start' ? block.argsRaw : '' : (block.call?.argsRaw ?? '')
  const prompt = promptText(argsRaw)
  const status = reading === 'running' ? t('row.running')
    : reading === 'stopped' ? t('row.stopped')
      : reading === 'error' ? t('row.error')
        : reading === 'failed' ? t('row.failed')
          : reading === 'partial' ? t('row.partial')
            : gallery !== null
              ? t('row.summary', {
                succeeded: gallery.images.length,
                variants: gallery.variants,
                ratio: gallery.aspectRatio,
              })
              : ''
  // Keep a stable continue-create callback so the gallery selection host does
  // not re-register on every render (which would fight a sibling job gallery
  // for the feed-wide dock).
  const continueAsReference = useCallback((images: readonly GeneratedImage[]) => {
    void useAsReference(images)
  }, [useAsReference])
  const matched = image2Template(image2TemplateIdForPrompt(prompt))
  const imageAlt = useCallback((index: number) => image2ImageAlt({
    prompt,
    ...matched === undefined ? {} : { templateName: t(matched.titleKey) },
    index,
  }), [matched, prompt, t])
  return (
    <div className={css.card} data-tool={toolName} data-state={reading}>
      <BatchPromptHeader
        prompt={prompt}
        fallbackTitle={t('row.title')}
        status={status}
        icon={reading === 'error' || reading === 'failed'
          ? <StateDot state="error" />
          : reading === 'stopped'
            ? <StateDot state="warning" />
            : <IconSparkleRegular size={14} />}
        trailing={inspect !== undefined
          ? (
            <button type="button" className={css.inspect} aria-label={t('row.inspect')} onClick={inspect}>
              <IconInspectOutlineRegular />
            </button>
          )
          : undefined}
        t={t}
      />
      {running && (
        <div className={css.waiting}>
          <span className={css.tileSpinner} aria-hidden />
          <span>{t('row.waiting')}</span>
        </div>
      )}
      {(reading === 'error' || reading === 'stopped') && (
        <p className={css.feedback}>{t(reading === 'stopped' ? 'row.stoppedHint' : 'row.errorHint')}</p>
      )}
      {gallery !== null && (
        <ImageGallery
          gallery={gallery}
          loadImage={loadImage}
          onUseAsReference={continueAsReference}
          imageAlt={imageAlt}
          t={t}
        />
      )}
    </div>
  )
}
