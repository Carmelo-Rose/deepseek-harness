/**
 * Image2 generate-parameter toolbar: template, model, quality, aspect, count,
 * and mode exit. Lives in the input dock above the composer card so those
 * chips never read as one control with the draft placeholder; exit rides this
 * focused ModeChip so the composer tool row never shows a lone identity+× pill.
 */

import { useState, type ReactNode } from 'react'
import {
  IconCopyOutline16, IconFullscreenOutline16, IconSparkle16, Menu, ModeChip,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2HdSize, Image2ModelChoice } from '@deepseek-ai/dsh-image2-mode/types'
import {
  IMAGE2_ASPECT_RATIOS, IMAGE2_MODEL_CAPABILITIES, IMAGE2_MODEL_CHOICES, IMAGE2_VARIANT_COUNTS,
} from './constants.ts'
import { image2SelectModel, image2SelectQuality } from './models.ts'
import type { createImage2Store, Image2ModeState } from './stores.ts'
import { applyImage2Template, IMAGE2_TEMPLATES, image2Template } from './templates.ts'
import css from './Image2Chip.module.css'
import toolbarCss from './Image2ParamsToolbar.module.css'

type OpenMenu = 'template' | 'model' | 'quality' | 'ratio' | 'variants' | null

/** Props for the Image2 parameter toolbar. */
export type Image2ParamsToolbarProps =
  PropsStore<ReturnType<typeof createImage2Store>>
  & PropsLocale<'image2'>
  & {
    /** Write a chosen template prompt into the composer draft. */
    setDraft: ((prompt: string) => void) | undefined
    /** Release composer tool focus and leave Image2 mode. */
    onExit: () => void
  }

/**
 * Render the Image2 generate-parameter toolbar.
 * @param props - store, draft writer, exit handler, and locale.
 * @returns the toolbar element.
 */
export function Image2ParamsToolbar({
  useStore, actions, setDraft, onExit, t,
}: Image2ParamsToolbarProps): ReactNode {
  const templateId = useStore(s => s.templateId)
  const model = useStore(s => s.model)
  const aspectRatio = useStore(s => s.aspectRatio)
  const variants = useStore(s => s.variants)
  const [open, setOpen] = useState<OpenMenu>(null)
  const template = image2Template(templateId)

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
    <div
      className={toolbarCss.toolbar}
      role="toolbar"
      aria-label={t('params.toolbar')}
      data-image2-params-toolbar
    >
      <ModeChip focused className={toolbarCss.chip}>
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
              setDraft: (prompt: string) => { setDraft?.(prompt) },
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
          open={open === 'model'}
          label={t('control.model')}
          value={t(`model.${model.model}`)}
          icon={<IconSparkle16 size={14} />}
          selectedId={model.model}
          items={IMAGE2_MODEL_CHOICES.map(choice => ({ id: choice, label: t(`model.${choice}`) }))}
          onOpenChange={(next) => { setOpen(next ? 'model' : null) }}
          onSelect={(id) => {
            actions.setModel(image2SelectModel(model, id as Image2ModelChoice))
            setOpen(null)
          }}
        />
        <QuickMenu
          open={open === 'quality'}
          label={t('control.quality')}
          value={model.quality === 'standard' ? t('quality.standard') : t('quality.hd', { size: model.size })}
          icon={<IconFullscreenOutline16 />}
          selectedId={model.quality === 'standard' ? 'standard' : model.size}
          items={[
            ...(IMAGE2_MODEL_CAPABILITIES[model.model].supportsStandard
              ? [{ id: 'standard' as const, label: t('quality.standard') }]
              : []),
            ...IMAGE2_MODEL_CAPABILITIES[model.model].hdSizes.map(size => ({ id: size, label: t('quality.hd', { size }) })),
          ]}
          onOpenChange={(next) => { setOpen(next ? 'quality' : null) }}
          onSelect={(id) => {
            actions.setModel(image2SelectQuality(model, id as 'standard' | Image2HdSize))
            setOpen(null)
          }}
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
            onExit()
          }}
        />
      </ModeChip>
    </div>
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
