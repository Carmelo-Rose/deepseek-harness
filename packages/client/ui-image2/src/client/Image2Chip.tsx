import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconCloseOutline16, IconSparkle16, Menu, type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { Image2GenerateResult } from '@deepseek-ai/dsh-image2-mode/types'
import type {
  ComposerAttachmentPresentation, ComposerSubmitInterceptor, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IMAGE2_ASPECT_RATIOS, IMAGE2_VARIANT_COUNTS } from './constants.ts'
import type { createImage2Store, Image2ModeState } from './stores.ts'
import { applyImage2Template, IMAGE2_TEMPLATES, image2Template } from './templates.ts'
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

type OpenMenu = 'template' | 'ratio' | 'variants' | null

/**
 * Toggle Image2 composer mode. While on, a pill exposes template, aspect, and
 * variant menus. Hidden only when this nested plugin is not composed (Host
 * `image2` Remote missing).
 */
export function Image2Chip({
  useStore, actions, inputActions: baseInputActions, setPresentation, registerSubmitInterceptor,
  serializeDraftImages, releaseDraftImage, generate, t,
}: Image2ChipProps) {
  // inputActions may be absent until the session input kit attaches.
  const inputActions = baseInputActions as (typeof baseInputActions) | undefined
  const active = useStore(s => s.active)
  const templateId = useStore(s => s.templateId)
  const aspectRatio = useStore(s => s.aspectRatio)
  const variants = useStore(s => s.variants)
  const historyOpen = useStore(s => s.historyOpen)
  const [open, setOpen] = useState<OpenMenu>(null)
  const stateRef = useRef<Image2ModeState>({
    active, templateId, aspectRatio, variants, historyOpen,
  })
  stateRef.current = { active, templateId, aspectRatio, variants, historyOpen }
  const template = image2Template(templateId)

  useEffect(() => {
    const next = image2Template(templateId)
    if (!active) setPresentation({ kind: 'rail' })
    else if (next?.structuredMode !== undefined) setPresentation({ kind: 'structured' })
    else setPresentation({ kind: 'rail', maxImages: 6 })
    return () => { setPresentation({ kind: 'rail' }) }
  }, [active, setPresentation, templateId])

  useEffect(() => {
    return registerSubmitInterceptor(async (request) => {
      const state = stateRef.current
      if (!state.active) return null
      const selected = image2Template(state.templateId)
      const prompt = request.text.trim() === '' ? (selected?.prompt ?? '') : request.text
      if (prompt.trim() === '') {
        return { kind: 'error', text: 'Image2: prompt is required' }
      }
      if (selected?.structuredMode !== undefined && request.imageIds.length !== 2) {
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
          return { kind: 'error', text: result.error.code }
        }
        for (const id of request.imageIds) releaseDraftImage(id)
        return { kind: 'success' }
      } catch (error: unknown) {
        return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
      }
    })
  }, [generate, registerSubmitInterceptor, releaseDraftImage, serializeDraftImages])

  if (!active) {
    return (
      <button
        type="button"
        className={css.idle}
        aria-pressed={false}
        aria-label={t('chip.off.aria')}
        onClick={() => { actions.setActive(true) }}
      >
        <IconSparkle16 size={14} />
        {t('chip.label')}
      </button>
    )
  }

  const templateItems: MenuEntry[] = IMAGE2_TEMPLATES.map(item => ({
    id: item.id,
    icon: <img src={item.thumbnail} alt="" className={css.menuThumb} />,
    label: (
      <span className={css.menuCopy}>
        <span className={css.menuTitle}>{t(item.titleKey)}</span>
        <span className={css.menuDesc}>{t(item.descriptionKey)}</span>
      </span>
    ),
  }))

  return (
    <span className={css.pill} data-active>
      <Menu
        open={open === 'template'}
        portal
        side="top"
        selectedId={templateId ?? undefined}
        items={templateItems}
        footer={[{ id: 'history', label: t('history.open') }]}
        onSelect={(id) => {
          if (id === 'history') {
            actions.setHistoryOpen(true)
            setOpen(null)
            return
          }
          const next = image2Template(id)
          /* v8 ignore next -- menu ids are IMAGE2_TEMPLATES plus history */
          if (next === undefined) return
          applyImage2Template(next, {
            setTemplateId: actions.setTemplateId,
            setAspectRatio: actions.setAspectRatio,
            setDraft: (prompt: string) => { inputActions?.setDraft(prompt) },
          })
          setOpen(null)
        }}
        onClose={() => { setOpen(current => current === 'template' ? null : current) }}
        anchor={(
          <button
            type="button"
            className={css.segment}
            aria-expanded={open === 'template'}
            aria-haspopup="menu"
            onClick={() => { setOpen(current => current === 'template' ? null : 'template') }}
          >
            <IconSparkle16 size={14} />
            <span>{template === undefined ? t('chip.label') : t(template.titleKey)}</span>
          </button>
        )}
      />
      <span className={css.rule} aria-hidden />
      <QuickMenu
        open={open === 'ratio'}
        label={t('control.ratio')}
        value={aspectRatio}
        selectedId={aspectRatio}
        items={IMAGE2_ASPECT_RATIOS.map(ratio => ({ id: ratio, label: ratio }))}
        onOpenChange={(next) => { setOpen(next ? 'ratio' : null) }}
        onSelect={(id) => {
          actions.setAspectRatio(id as Image2ModeState['aspectRatio'])
          setOpen(null)
        }}
      />
      <span className={css.rule} aria-hidden />
      <QuickMenu
        open={open === 'variants'}
        label={t('control.variants')}
        value={t('control.variants.value', { count: variants })}
        selectedId={String(variants)}
        items={IMAGE2_VARIANT_COUNTS.map(count => ({
          id: String(count),
          label: t('control.variants.value', { count }),
        }))}
        onOpenChange={(next) => { setOpen(next ? 'variants' : null) }}
        onSelect={(id) => {
          actions.setVariants(Number(id) as Image2ModeState['variants'])
          setOpen(null)
        }}
      />
      <button
        type="button"
        className={css.exit}
        aria-label={t('chip.on.aria')}
        onClick={() => {
          setOpen(null)
          actions.setActive(false)
        }}
      >
        <IconCloseOutline16 size={12} />
      </button>
    </span>
  )
}

function QuickMenu({
  open, label, value, selectedId, items, onOpenChange, onSelect,
}: {
  open: boolean
  label: string
  value: string
  selectedId: string
  items: readonly MenuEntry[]
  onOpenChange: (open: boolean) => void
  onSelect: (id: string) => void
}): ReactNode {
  return (
    <Menu
      open={open}
      portal
      side="top"
      compact
      selectedId={selectedId}
      items={items}
      onSelect={onSelect}
      onClose={() => { onOpenChange(false) }}
      anchor={(
        <button
          type="button"
          className={css.segment}
          aria-label={label}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={() => { onOpenChange(!open) }}
        >
          {value}
        </button>
      )}
    />
  )
}
