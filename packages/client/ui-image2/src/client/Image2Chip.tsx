import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconCopyOutline16, IconFullscreenOutline16, IconSparkle16, Menu, ModeChip,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { Image2GenerateResult } from '@deepseek-ai/dsh-image2-mode/types'
import type {
  ComposerAttachmentPresentation, ComposerSubmitInterceptor, ComposerTool, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IMAGE2_ASPECT_RATIOS, IMAGE2_TOOL_ID, IMAGE2_VARIANT_COUNTS } from './constants.ts'
import type { createImage2Store, Image2ModeState } from './stores.ts'
import { applyImage2Template, IMAGE2_TEMPLATES, image2Template } from './templates.ts'
import css from './Image2Chip.module.css'

/** Injected face of the Image2 composer chip. */
export interface Image2ChipInjected {
  setPresentation: (presentation: ComposerAttachmentPresentation) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  serializeDraftImages: (imageIds: readonly DraftAttachmentId[]) => Promise<readonly EncodedImageAttachment[]>
  releaseDraftImage: (id: DraftAttachmentId) => void
  /** Take or release the composer tool focus for this entry. */
  setFocus: (id: string | null) => void
  generate: (request: {
    prompt: string
    aspectRatio: Image2ModeState['aspectRatio']
    variants: Image2ModeState['variants']
    images?: readonly EncodedImageAttachment[]
  }) => Promise<Image2GenerateResult>
  hooks: {
    /** The entry id holding composer tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
    /** Every registered composer tool in row order, for the mode switcher. */
    toolRoster: ObservableSnapshot<readonly ComposerTool[]>
  }
}

/** Chip props: session standard kit, Image2 store, inject, locale. */
export type Image2ChipProps =
  PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & InjectFace<Image2ChipInjected>
  & PropsLocale<'image2'>

type OpenMenu = 'template' | 'ratio' | 'variants' | null

/**
 * The Image2 composer tool chip. Idle it is one segment naming the mode;
 * focused it exposes the template target and the aspect/count parameters,
 * alongside the shared tool-switch and exit controls.
 */
export function Image2Chip({
  useStore, actions, inputActions: baseInputActions, useToolFocus, useToolRoster,
  setPresentation, registerSubmitInterceptor,
  serializeDraftImages, releaseDraftImage, setFocus, generate, t,
}: Image2ChipProps) {
  // inputActions may be absent until the session input kit attaches.
  const inputActions = baseInputActions as (typeof baseInputActions) | undefined
  const focusedId = useToolFocus(id => id)
  const tools = useToolRoster(list => list)
  const active = focusedId === IMAGE2_TOOL_ID
  const templateId = useStore(s => s.templateId)
  const aspectRatio = useStore(s => s.aspectRatio)
  const variants = useStore(s => s.variants)
  const [open, setOpen] = useState<OpenMenu>(null)
  // Only the facts the Send interceptor reads; the ref exists so the
  // interceptor registration does not re-run on every parameter change.
  const stateRef = useRef<Pick<Image2ModeState, 'templateId' | 'aspectRatio' | 'variants'> & { active: boolean }>({
    active, templateId, aspectRatio, variants,
  })
  stateRef.current = { active, templateId, aspectRatio, variants }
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
        return { kind: 'error', text: t('submit.error.promptRequired') }
      }
      if (selected?.structuredMode !== undefined && request.imageIds.length !== 2) {
        return { kind: 'error', text: t('submit.error.structuredImages') }
      }
      try {
        // The template track is an empty state: a committed submit retires it
        // right away, without waiting for the vendor run to settle. Templates
        // stay reachable from the chip's template menu.
        actions.markGenerated()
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
  }, [actions, generate, registerSubmitInterceptor, releaseDraftImage, serializeDraftImages, t])

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
  if (focusedId !== null && !active) return null

  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('chip.off.aria')}
          icon={<IconSparkle16 size={14} />}
          onClick={() => { setFocus(IMAGE2_TOOL_ID) }}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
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
    <ModeChip focused>
      <ModeChip.Back
        label={t('chip.switch.aria')}
        items={tools.map(tool => ({ id: tool.id, label: tool.label }))}
        selectedId={IMAGE2_TOOL_ID}
        onSelect={setFocus}
      />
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
        onClose={() => { setOpen(null) }}
        anchor={(
          <ModeChip.Segment
            kind="target"
            label={t('control.template')}
            icon={<IconSparkle16 size={14} />}
            expanded={open === 'template'}
            onClick={() => { setOpen(current => current === 'template' ? null : 'template') }}
          >
            {template === undefined ? t('chip.label') : t(template.titleKey)}
          </ModeChip.Segment>
        )}
      />
      <QuickMenu
        open={open === 'ratio'}
        label={t('control.ratio')}
        value={aspectRatio}
        icon={<IconFullscreenOutline16 />}
        selectedId={aspectRatio}
        items={IMAGE2_ASPECT_RATIOS.map(ratio => ({ id: ratio, label: ratio }))}
        onOpenChange={(next) => { setOpen(next ? 'ratio' : null) }}
        onSelect={(id) => {
          actions.setAspectRatio(id as Image2ModeState['aspectRatio'])
          setOpen(null)
        }}
      />
      <QuickMenu
        open={open === 'variants'}
        label={t('control.variants')}
        value={t('control.variants.value', { count: variants })}
        icon={<IconCopyOutline16 />}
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
      <ModeChip.Exit
        label={t('chip.on.aria')}
        onClick={() => {
          setOpen(null)
          setFocus(null)
        }}
      />
    </ModeChip>
  )
}

function QuickMenu({
  open, label, value, icon, selectedId, items, onOpenChange, onSelect,
}: {
  open: boolean
  label: string
  value: string
  icon: ReactNode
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
        <ModeChip.Segment
          kind="param"
          label={label}
          icon={icon}
          expanded={open}
          onClick={() => { onOpenChange(!open) }}
        >
          {value}
        </ModeChip.Segment>
      )}
    />
  )
}
