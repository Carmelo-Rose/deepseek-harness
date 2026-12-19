// generate_image toolview: a prompt-titled batch row (icon + status) whose
// settled body is the selectable result gallery.

import { useCallback } from 'react'
import { IconInspectOutlineRegular, IconSparkleRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { BatchPromptHeader } from './BatchPromptHeader.tsx'
import { ImageGallery } from './ImageGallery.tsx'
import { galleryOf, type GeneratedImage } from './meta.ts'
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
  let parsed: { prompt?: unknown } | undefined
  try {
    parsed = JSON.parse(argsRaw) as { prompt?: unknown }
  } catch (_notJson) {
    // Non-JSON args (mid-stream truncation): fall through to the raw string.
  }
  if (parsed !== undefined) {
    return typeof parsed.prompt === 'string' && parsed.prompt !== '' ? parsed.prompt : ''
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
  toolName, block, inspect, loadImage, useAsReference, recordUiAction = () => undefined, t,
}: GenerateImageRowProps) {
  const running = !('kind' in block)
  const gallery = galleryOf(block)
  const stopped = !running && block.error?.code === 'interrupted'
  let reading: RowReading
  if (running) reading = 'running'
  else if (stopped) reading = 'stopped'
  else if (block.isError) reading = 'error'
  else if (gallery === null) reading = 'ok'
  else if (gallery.images.length === 0) reading = 'failed'
  else if (gallery.failedSlots.length > 0) reading = 'partial'
  else reading = 'ok'
  let argsRaw: string
  if (running) argsRaw = block.phase === 'start' ? block.argsRaw : ''
  else argsRaw = block.call?.argsRaw ?? ''
  const prompt = promptText(argsRaw)
  let status: string
  if (reading === 'running') status = t('row.running')
  else if (reading === 'stopped') status = t('row.stopped')
  else if (reading === 'error') status = t('row.error')
  else if (reading === 'failed') status = t('row.failed')
  else if (reading === 'partial') status = t('row.partial')
  else if (gallery !== null) {
    status = t('row.summary', {
      succeeded: gallery.images.length,
      variants: gallery.variants,
      ratio: gallery.aspectRatio,
    })
  } else status = ''
  // Keep a stable continue-create callback so the gallery selection host does
  // not re-register on every render (which would fight a sibling job gallery
  // for the feed-wide dock).
  const continueAsReference = useCallback((images: readonly GeneratedImage[]) => {
    void useAsReference(images)
  }, [useAsReference])
  let icon
  if (reading === 'error' || reading === 'failed') icon = <StateDot state="error" />
  else if (reading === 'stopped') icon = <StateDot state="warning" />
  else icon = <IconSparkleRegular size={14} />
  return (
    <div className={css.card} data-tool={toolName} data-state={reading}>
      <BatchPromptHeader
        prompt={prompt}
        fallbackTitle={t('row.title')}
        status={status}
        icon={icon}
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
          recordUiAction={recordUiAction}
          t={t}
        />
      )}
    </div>
  )
}
