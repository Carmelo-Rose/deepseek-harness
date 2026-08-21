import { useEffect, useRef } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { Image2GenerateResult } from '@deepseek-ai/dsh-image2-mode/types'
import type {
  ComposerAttachmentPresentation, ComposerSubmitInterceptor, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { createImage2Store, Image2ModeState } from './stores.ts'
import { image2Template } from './templates.ts'
import css from './Image2Chip.module.css'

/** Injected face of the Image2 composer chip. */
export interface Image2ChipInjected {
  setPresentation: (presentation: ComposerAttachmentPresentation) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  serializeDraftImages: (imageIds: readonly DraftAttachmentId[]) => Promise<readonly EncodedImageAttachment[]>
  releaseDraftImage: (id: DraftAttachmentId) => void
  generate: (request: {
    prompt: string
    aspectRatio: Image2ModeState['aspectRatio']
    variants: Image2ModeState['variants']
    images?: readonly EncodedImageAttachment[]
  }) => Promise<Image2GenerateResult>
}

/** Chip props: session standard kit, Image2 store, inject, locale. */
export type Image2ChipProps =
  PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & InjectFace<Image2ChipInjected>
  & PropsLocale<'image2'>

/**
 * Toggle Image2 composer mode. Hidden only when this nested plugin is not
 * composed (Host `image2` Remote missing).
 */
export function Image2Chip({
  useStore, actions, setPresentation, registerSubmitInterceptor,
  serializeDraftImages, releaseDraftImage, generate, t,
}: Image2ChipProps) {
  const active = useStore(s => s.active)
  const templateId = useStore(s => s.templateId)
  const aspectRatio = useStore(s => s.aspectRatio)
  const variants = useStore(s => s.variants)
  const historyOpen = useStore(s => s.historyOpen)
  const stateRef = useRef<Image2ModeState>({
    active, templateId, aspectRatio, variants, historyOpen,
  })
  stateRef.current = { active, templateId, aspectRatio, variants, historyOpen }

  useEffect(() => {
    const template = image2Template(templateId)
    if (!active) setPresentation({ kind: 'rail' })
    else if (template?.structuredMode !== undefined) setPresentation({ kind: 'structured' })
    else setPresentation({ kind: 'rail', maxImages: 6 })
    return () => { setPresentation({ kind: 'rail' }) }
  }, [active, setPresentation, templateId])

  useEffect(() => {
    return registerSubmitInterceptor(async (request) => {
      const state = stateRef.current
      if (!state.active) return null
      const template = image2Template(state.templateId)
      const prompt = request.text.trim() === '' ? (template?.prompt ?? '') : request.text
      if (prompt.trim() === '') {
        return { kind: 'error', text: 'Image2: prompt is required' }
      }
      if (template?.structuredMode !== undefined && request.imageIds.length !== 2) {
        return { kind: 'error', text: 'Image2: structured templates need exactly two reference images' }
      }
      try {
        const encoded = await serializeDraftImages(request.imageIds)
        const result = await generate({
          prompt,
          aspectRatio: state.aspectRatio,
          variants: state.variants,
          ...encoded.length === 0 ? {} : { images: encoded },
        })
        if (!result.ok) {
          return { kind: 'error', text: `${result.error.code}` }
        }
        for (const id of request.imageIds) releaseDraftImage(id)
        return { kind: 'success' }
      } catch (error: unknown) {
        return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
      }
    })
  }, [generate, registerSubmitInterceptor, releaseDraftImage, serializeDraftImages])

  return (
    <button
      type="button"
      className={css.chip}
      data-active={active || undefined}
      aria-pressed={active}
      aria-label={active ? t('chip.on.aria') : t('chip.off.aria')}
      onClick={() => { actions.setActive(!active) }}
    >
      {t('chip.label')}
    </button>
  )
}
