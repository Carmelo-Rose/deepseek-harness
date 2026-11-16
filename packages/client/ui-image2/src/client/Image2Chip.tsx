import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  IconClockOutlineRegular, IconCopyOutlineRegular, IconFullscreenOutlineRegular, IconImageOutlineRegular,
  IconPaperclipOutlineRegular, IconPlusOutlineMedium, IconSlidersTwoOutlineRegular, IconSparkleRegular,
  IconUserOutlineRegular, Menu, ModeChip, StudioControlBar, StudioControlButton, StudioModeSwitcher,
  type MenuEntry, type StudioModeOption,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { EncodedImageAttachment, ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { Image2Effort, Image2HdSize, Image2ModelChoice, Image2ReferenceModelChoice } from '@deepseek-ai/dsh-image2-mode/types'
import { image2SelectionForNewRun, resolveImage2Model } from '@deepseek-ai/dsh-image2-mode/types'
import type { UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type { GrsaiModelStatusSnapshot } from '@deepseek-ai/dsh-grsai-model-status/types'
import type {
  ComposerAttachmentPresentation, ComposerSubmitInterceptor, ComposerSubmitReference, ComposerTool,
  DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  IMAGE2_ASPECT_RATIOS, IMAGE2_MAX_IMAGES, IMAGE2_MODEL_CAPABILITIES, IMAGE2_MODEL_EFFORT_TIERS,
  IMAGE2_SUBJECT_SOURCE, IMAGE2_TOOL_ID,
} from './constants.ts'
import {
  image2ClampVariants, image2EntitlementsOf, image2FallbackSelection, image2PermittedReferenceChoices,
  image2SelectPermittedModel, isImage2SelectionPermitted,
} from './entitlements.ts'
import {
  image2QualityTierLabel, image2SelectEffort, image2SelectModel, image2SelectQuality, image2VisibleHdMark,
} from './models.ts'
import { RatioGlyph } from './RatioGlyph.tsx'
import type { Image2SubjectBlock } from './subjects.ts'
import type { createImage2Store, Image2ModeState } from './stores.ts'
import type { Image2SavedTemplatesState } from './saved-templates.ts'
import { image2TemplateCard, image2TemplateCards, type Image2TemplateCard } from './template-cards.ts'
import {
  IMAGE2_EDGE_MODES, image2Template, type Image2Template,
} from './templates.ts'
import css from './Image2Chip.module.css'

/** Injected face of the Image2 composer chip. */
export interface Image2ChipInjected {
  setPresentation: (presentation: ComposerAttachmentPresentation) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  releaseDraftAttachment: (id: DraftAttachmentId) => void
  /** Keep only image-kind ids from the current generic attachment draft. */
  imageAttachmentIds: (ids: readonly DraftAttachmentId[]) => readonly DraftAttachmentId[]
  /** Take or release the composer tool focus for this entry. */
  setFocus: (id: string | null) => void
  /**
   * Publish generate-mode draft placeholder while this chip holds focus, or
   * clear it when the mode releases so chat copy returns.
   */
  setPlaceholder: (text: string | null) => void
  /**
   * Publish whether `@subject` may be offered and sent right now. The chip
   * owns that fact: it is the one holding the composer focus and the template.
   */
  setSubjectBlock: (block: Image2SubjectBlock) => void
  /** Open the `@subject` creation modal from the `+ 参考内容` menu. */
  openSubjectPanel?: () => void
  /** Drop the subjects (and their chips) derived from one removed rail image. */
  dropSubjectsOfImage: (id: DraftAttachmentId) => void
  /**
   * Compile and send one Image2 submission: merge rail images with the
   * `@subject` pictures, rewrite subject occurrences to `参考图N（name）`,
   * prepend the fixed template base images, and call the Host Remote.
   */
  submit: (request: {
    prompt: string
    draftText: string
    references: readonly ComposerSubmitReference[]
    imageIds: readonly DraftAttachmentId[]
    model: Image2ModeState['model']
    includeReferenceModels: boolean
    referenceModels: readonly Image2ReferenceModelChoice[] | null
    aspectRatio: Image2ModeState['aspectRatio']
    variants: Image2ModeState['variants']
    baseImages?: readonly EncodedImageAttachment[]
    edge?: {
      mode: Image2ModeState['edgeMode']
      masters: NonNullable<Image2Template['edgeMasters']>
    }
  }) => Promise<{ ok: true } | { ok: false; message: string }>
  /**
   * Release the `@subject` send marks the chip codec set for this attempt and
   * reconcile the rail-image teardowns skipped while they were held. `committed`
   * is true only when the submission reached the vendor.
   */
  endSubjectSend: (refs: readonly string[], committed: boolean) => void
  /** Session-authorized loader for a saved card's thumbnail. */
  loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  /** Local click log. Absent in a composition that has not mounted the writer. */
  recordUiAction?: UiActionRecorder
  hooks: {
    /** The entry id holding composer tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
    /** Every registered composer tool in row order, for the mode switcher. */
    toolRoster: ObservableSnapshot<readonly ComposerTool[]>
    /** The Host's saved templates and card arrangement, as this tab last read them. */
    savedTemplates: ObservableSnapshot<Image2SavedTemplatesState>
    /**
     * The vendor's maintenance observation for this deployment's routes, or
     * null while none has been read. Null renders no status.
     */
    modelStatus: ObservableSnapshot<GrsaiModelStatusSnapshot | null>
  }
}

/** Chip props: session standard kit, Image2 store, inject, locale. */
export type Image2ChipProps =
  PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & InjectFace<Image2ChipInjected>
  & PropsLocale<'image2'>

type OpenMenu = 'reference' | 'model' | 'quality' | 'edge' | 'ratio' | 'variants' | null

/** Footer row id in the model menu: toggle parallel reference-model runs. */
const INCLUDE_REFERENCE_MODELS_ID = 'include-reference-models'
const REFERENCE_MODEL_PREFIX = 'reference-model:'

/**
 * The Image2 composer control entry. Idle it renders a single ModeChip in the
 * Agent tool row; focused it renders the Studio bottom control bar with the
 * Creation Type switcher, reference content, model, quality, edge, ratio, count, and history.
 */
export function Image2Chip({
  useStore, actions, useInput, useToolFocus, useToolRoster, useProjection,
  setPresentation, registerSubmitInterceptor, releaseDraftAttachment, imageAttachmentIds, setFocus,
  setPlaceholder, setSubjectBlock, openSubjectPanel, dropSubjectsOfImage, submit, endSubjectSend,
  useSavedTemplates, registerActivation, pickAttachments, useModelStatus, recordUiAction = () => undefined, t,
}: Image2ChipProps) {
  const focusedId = useToolFocus(id => id)
  const roster = useToolRoster(items => items)
  const active = focusedId === IMAGE2_TOOL_ID
  const templateId = useStore(s => s.templateId)
  const storedModel = useStore(s => s.model)
  const model = image2SelectionForNewRun(storedModel)
  const vendorStatus = useModelStatus(snapshot => snapshot)
  const storedIncludeReferenceModels = useStore(s => s.includeReferenceModels)
  const storedReferenceModels = useStore(s => s.referenceModels)
  const aspectRatio = useStore(s => s.aspectRatio)
  const variants = useStore(s => s.variants)
  const edgeMode = useStore(s => s.edgeMode)
  const attachmentIds = useInput(state => state.attachmentIds)
  const imageIds = imageAttachmentIds(attachmentIds)
  const entitlements = image2EntitlementsOf(useProjection('entitlements'))
  const availableReferences = image2PermittedReferenceChoices(model.model, entitlements)
  const selectedReferences = availableReferences.filter(choice => storedReferenceModels === null || storedReferenceModels.includes(choice))
  const referenceCount = selectedReferences.length
  const includeReferenceModels = storedIncludeReferenceModels && referenceCount > 0

  useEffect(() => {
    if (storedIncludeReferenceModels && availableReferences.length === 0) actions.setIncludeReferenceModels(false)
    if (storedReferenceModels !== null) {
      const allowed = storedReferenceModels.filter(choice => entitlements.referenceModels.includes(choice)
        && choice !== 'nano-banana-2'
        && (choice !== 'gpt-image-2.6' || entitlements.hdSizes.includes('1K'))
        && (choice !== 'nano-banana-2.1' || entitlements.hdSizes.includes('2K')))
      if (allowed.length !== storedReferenceModels.length) actions.setReferenceModels(allowed)
    }
  }, [storedIncludeReferenceModels, storedReferenceModels, availableReferences.length, entitlements, actions])

  useEffect(() => {
    const offered = model.quality !== 'hd'
      || IMAGE2_MODEL_CAPABILITIES[model.model].hdSizes.includes(model.size)
    const candidate = offered ? model : image2SelectQuality(model, model.size)
    if (candidate !== storedModel && isImage2SelectionPermitted(candidate, entitlements)) {
      actions.setModel(candidate)
    } else if (!isImage2SelectionPermitted(candidate, entitlements)) {
      const fallback = image2FallbackSelection(entitlements)
      /* v8 ignore next -- shipped entitlement catalogs always include a fallback model */
      if (fallback !== undefined) actions.setModel(fallback)
    }
    const lockedVariants = image2Template(templateId)?.variants
    if (templateId === 'tpl-viral-hero' && aspectRatio !== '1:1') actions.setAspectRatio('1:1')
    if (lockedVariants !== undefined) {
      if (variants !== lockedVariants) actions.setVariants(lockedVariants)
      return
    }
    const clamped = image2ClampVariants(variants, entitlements)
    if (clamped !== undefined && clamped !== variants) actions.setVariants(clamped)
  }, [model, storedModel, variants, aspectRatio, entitlements, actions, templateId])

  const saved = useSavedTemplates(state => state)
  const cards = useMemo(
    () => image2TemplateCards({ saved: saved.items, order: saved.order, t }),
    [saved.items, saved.order, t],
  )
  const [open, setOpen] = useState<OpenMenu>(null)
  const statusOf = (selection: Image2ModeState['model']) => {
    if (vendorStatus === null) return undefined
    if (vendorStatus.unknown) return 'unknown'
    return vendorStatus.models.find(row => row.model === resolveImage2Model(selection).model)?.status ?? 'unknown'
  }
  const selectedStatus = statusOf(model)
  const template = image2TemplateCard(cards, templateId)
  type Image2SendState = Pick<Image2ModeState, 'model' | 'includeReferenceModels' | 'referenceModels' | 'aspectRatio' | 'variants' | 'edgeMode'>
    & { active: boolean; template: Image2TemplateCard | undefined }
  const stateRef = useRef<Image2SendState>({
    active, template, model, includeReferenceModels, referenceModels: storedReferenceModels, aspectRatio, variants, edgeMode,
  })
  stateRef.current = {
    active, template, model, includeReferenceModels, referenceModels: storedReferenceModels, aspectRatio, variants, edgeMode,
  }
  const structured = template?.structuredMode !== undefined
  const baseSlots = (image2Template(templateId)?.baseImages?.length ?? 0) === 0 ? 0 : 1
  const lockedVariants = image2Template(templateId)?.variants
  const hasEdgeChoice = image2Template(templateId)?.edgeMasters !== undefined
  const lockedAspect = templateId === 'tpl-viral-hero' ? '1:1' as const : undefined
  const activate = useCallback(() => { setFocus(IMAGE2_TOOL_ID) }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  useEffect(() => {
    setPlaceholder(active ? t('placeholder.generate') : null)
    return () => { setPlaceholder(null) }
  }, [active, setPlaceholder, t])

  useEffect(() => {
    setSubjectBlock(!active ? 'inactive' : structured ? 'structured' : undefined)
    return () => { setSubjectBlock('inactive') }
  }, [active, structured, setSubjectBlock])

  const previousImageIds = useRef<readonly DraftAttachmentId[]>(imageIds)
  useEffect(() => {
    const gone = previousImageIds.current.filter(id => !imageIds.includes(id))
    previousImageIds.current = imageIds
    for (const id of gone) dropSubjectsOfImage(id)
  }, [imageIds, dropSubjectsOfImage])

  useEffect(() => {
    if (!active) setPresentation({ kind: 'rail' })
    else if (structured) setPresentation({ kind: 'structured' })
    else setPresentation({ kind: 'rail', maxImages: IMAGE2_MAX_IMAGES - baseSlots })
    return () => { setPresentation({ kind: 'rail' }) }
  }, [active, setPresentation, structured, baseSlots])

  useEffect(() => {
    return registerSubmitInterceptor(async (request) => {
      const state = stateRef.current
      if (request.composerFocus !== undefined && request.composerFocus.id !== IMAGE2_TOOL_ID) return null
      const incoming: readonly ComposerSubmitReference[] = Array.isArray(request.references)
        ? request.references
        : []
      const subjectRefs = incoming
        .filter(reference => reference.source === IMAGE2_SUBJECT_SOURCE)
        .map(reference => reference.ref)
      let committed = false
      try {
        if (!state.active) {
          return request.composerFocus?.id === IMAGE2_TOOL_ID
            ? { kind: 'error', text: t('submit.error.modeChanged') } : null
        }
        const requestImageIds = imageAttachmentIds(request.attachmentIds)
        if (requestImageIds.length !== request.attachmentIds.length) {
          return { kind: 'error', text: t('submit.error.imagesOnly') }
        }
        const selected = state.template
        const prompt = request.text.trim() === ''
          ? (selected?.prompt ?? '')
          : request.text
        if (prompt.trim() === '') {
          return { kind: 'error', text: t('submit.error.promptRequired') }
        }
        if (selected?.structuredMode !== undefined && requestImageIds.length !== 2) {
          return { kind: 'error', text: t('submit.error.structuredImages') }
        }
        if (selected?.minImages !== undefined && requestImageIds.length < selected.minImages) {
          return { kind: 'error', text: t('submit.error.minImages', { count: selected.minImages }) }
        }
        const fromTemplate = request.text.trim() === ''
        actions.markGenerated()
        const builtin = image2Template(selected?.id)
        const edgeMasters = builtin?.edgeMasters
        const outcome = await submit({
          prompt,
          draftText: fromTemplate ? prompt : request.draftText,
          references: fromTemplate ? [] : request.references,
          imageIds: requestImageIds,
          model: state.model,
          includeReferenceModels: state.includeReferenceModels,
          referenceModels: state.referenceModels,
          aspectRatio: state.template?.id === 'tpl-viral-hero' ? '1:1' : state.aspectRatio,
          variants: builtin?.variants ?? state.variants,
          ...selected === undefined ? {} : {
            inspiration: { id: selected.id, origin: selected.kind, name: selected.title },
          },
          ...(edgeMasters === undefined
            ? {}
            : { edge: { mode: state.edgeMode, masters: edgeMasters } }),
        })
        if (!outcome.ok) return { kind: 'error', text: outcome.message }
        for (const id of requestImageIds) releaseDraftAttachment(id)
        committed = true
        return { kind: 'success' }
      } catch (error: unknown) {
        return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
      } finally {
        endSubjectSend(subjectRefs, committed)
      }
    })
  }, [actions, endSubjectSend, imageAttachmentIds, registerSubmitInterceptor, releaseDraftAttachment, submit, t])

  if (focusedId !== null && !active) return null

  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('chip.off.aria')}
          icon={<IconImageOutlineRegular size={14} />}
          onClick={activate}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  const hasVideoMode = roster.some(tool => tool.id === 'generate-video')
  const modeOptions: readonly StudioModeOption[] = [
    ...(hasVideoMode ? [{ id: 'generate-video', label: t('studio.mode.video'), icon: 'video' as const }] : []),
    { id: IMAGE2_TOOL_ID, label: t('studio.mode.image'), icon: 'image' as const },
    { id: 'agent', label: t('studio.mode.agent'), icon: 'agent' as const },
  ]

  const referenceItems: MenuEntry[] = [
    {
      id: 'upload',
      label: t('studio.reference.upload'),
      icon: <IconPaperclipOutlineRegular size={14} />,
    },
    ...(openSubjectPanel === undefined ? [] : [{
      id: 'subject',
      label: t('studio.reference.subject'),
      icon: <IconUserOutlineRegular size={14} />,
      disabled: structured,
    }]),
  ]

  return (
    <StudioControlBar>
      <StudioModeSwitcher
        headingLabel={t('studio.modeHeader')}
        triggerLabel={t('studio.modeSwitch')}
        activeLabel={t('chip.label')}
        activeIcon="image"
        selectedId={IMAGE2_TOOL_ID}
        options={modeOptions}
        onSelect={(id) => {
          setOpen(null)
          setFocus(id === 'agent' ? null : id)
        }}
      />
      <Menu
        open={open === 'reference'}
        portal
        side="top"
        compact
        items={referenceItems}
        onSelect={(id) => {
          setOpen(null)
          if (id === 'upload') pickAttachments()
          if (id === 'subject') openSubjectPanel?.()
        }}
        onClose={() => { setOpen(null) }}
        anchor={(
          <StudioControlButton
            label={t('studio.reference')}
            icon={<IconPlusOutlineMedium size={13} />}
            expanded={open === 'reference'}
            onClick={() => { setOpen(current => current === 'reference' ? null : 'reference') }}
          >
            {t('studio.reference')}
          </StudioControlButton>
        )}
      />
      <span className={css.modelChipWrap}>
        <span className={css.modelAnchor}>
        <Menu
          open={open === 'model'}
          portal
          side="top"
          compact
          listClassName={css.modelMenu}
          selectedIds={[
            ...(model.effort !== undefined
              ? [model.model, `${model.model}:${model.effort}`]
              : IMAGE2_MODEL_EFFORT_TIERS[model.model].includes('auto')
                ? [model.model, `${model.model}:auto`]
                : [model.model]),
            ...(includeReferenceModels ? [INCLUDE_REFERENCE_MODELS_ID] : []),
            ...selectedReferences.map(choice => `${REFERENCE_MODEL_PREFIX}${choice}`),
          ]}
          items={entitlements.models.map(choice => ({
            id: choice,
            label: (
              <span className={css.modelLabel}>
                {t(`model.${choice}`)}
                {statusOf(image2SelectModel(model, choice)) === 'maintenance' ? (
                  <span className={css.maintenanceTag}>{t('status.maintenance')}</span>
                ) : statusOf(image2SelectModel(model, choice)) === 'unknown' ? (
                  <span className={css.menuDesc}>{t('status.unknown')}</span>
                ) : null}
              </span>
            ),
            disabled: statusOf(image2SelectModel(model, choice)) === 'maintenance',
            ...(statusOf(image2SelectModel(model, choice)) !== 'maintenance' && IMAGE2_MODEL_EFFORT_TIERS[choice].length > 0 ? {
              selectableWithSubmenu: true,
              submenu: IMAGE2_MODEL_EFFORT_TIERS[choice].map(tier => ({
                id: `${choice}:${tier}`,
                label: t(`effort.${tier}`),
              })),
            } : {}),
          }))}
          footer={availableReferences.length > 0 ? [
            {
              id: INCLUDE_REFERENCE_MODELS_ID,
              label: t('control.referenceModels', { count: referenceCount }),
              submenu: availableReferences.map(choice => ({
                id: `${REFERENCE_MODEL_PREFIX}${choice}`,
                label: t(`referenceModels.model.${choice}`),
              })),
              selectableWithSubmenu: true,
            },
          ] : []}
          onSelect={(id) => {
            if (id === INCLUDE_REFERENCE_MODELS_ID) {
              actions.setIncludeReferenceModels(referenceCount > 0 && !includeReferenceModels)
              return
            }
            if (id.startsWith(REFERENCE_MODEL_PREFIX)) {
              const choice = id.slice(REFERENCE_MODEL_PREFIX.length) as Image2ReferenceModelChoice
              /* v8 ignore next -- the model menu only emits permitted reference-model ids */
              if (!availableReferences.includes(choice)) return
              const current = storedReferenceModels ?? availableReferences
              const next = current.includes(choice)
                ? current.filter(candidate => candidate !== choice)
                : [...current, choice]
              actions.setReferenceModels(next)
              if (next.length === 0) actions.setIncludeReferenceModels(false)
              return
            }
            const sep = id.indexOf(':')
            if (sep === -1) {
              actions.setModel(image2SelectPermittedModel(model, id as Image2ModelChoice, entitlements))
            } else {
              const choice = id.slice(0, sep) as Image2ModelChoice
              const tier = id.slice(sep + 1) as Image2Effort
              actions.setModel(image2SelectEffort(image2SelectPermittedModel(model, choice, entitlements), tier))
            }
            setOpen(null)
          }}
          onClose={() => { setOpen(null) }}
          anchor={(
            <StudioControlButton
              label={t('control.model')}
              icon={<IconSparkleRegular size={14} />}
              accentIcon
              spark
              expanded={open === 'model'}
              onClick={() => { setOpen(current => current === 'model' ? null : 'model') }}
            >
              {t(`model.${model.model}`)}
              {selectedStatus === 'maintenance' || selectedStatus === 'unknown' ? ` · ${t(`status.${selectedStatus}`)}` : ''}
            </StudioControlButton>
          )}
        />
        {includeReferenceModels ? (
          <span className={css.referenceBadge} aria-hidden="true">+{referenceCount}</span>
        ) : null}
        </span>
        {image2VisibleHdMark(model) ? (
          <span
            className={css.hdMark}
            data-hd-mark=""
            key={`${model.model}:${model.quality === 'hd' ? model.size : 'standard'}`}
            aria-hidden="true"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
              <path d="M1.5 4.25V2.25C1.5 1.84 1.84 1.5 2.25 1.5H4.25" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
              <path d="M9.75 1.5H11.75C12.16 1.5 12.5 1.84 12.5 2.25V4.25" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
              <path d="M12.5 9.75V11.75C12.5 12.16 12.16 12.5 11.75 12.5H9.75" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
              <path d="M4.25 12.5H2.25C1.84 12.5 1.5 12.16 1.5 11.75V9.75" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
          </span>
        ) : null}
      </span>
      <QuickMenu
        open={open === 'quality'}
        label={t('control.quality')}
        value={image2QualityTierLabel(model.quality === 'standard' ? 'standard' : model.size, t, model.model)}
        icon={<IconFullscreenOutlineRegular size={14} />}
        selectedId={model.quality === 'standard' ? 'standard' : model.size}
        items={[
          ...(IMAGE2_MODEL_CAPABILITIES[model.model].supportsStandard
            ? [{ id: 'standard' as const, label: t('quality.standard') }]
            : []),
          ...IMAGE2_MODEL_CAPABILITIES[model.model].hdSizes
            .filter(size => entitlements.hdSizes.includes(size))
            .map(size => ({ id: size, label: image2QualityTierLabel(size, t, model.model) })),
        ]}
        onOpenChange={(next) => { setOpen(next ? 'quality' : null) }}
        onSelect={(id) => {
          actions.setModel(image2SelectQuality(model, id as 'standard' | Image2HdSize))
          setOpen(null)
        }}
      />
      {hasEdgeChoice ? (
        <QuickMenu
          open={open === 'edge'}
          label={t('control.edge')}
          value={t(`edge.${edgeMode}`)}
          icon={<IconSlidersTwoOutlineRegular size={14} />}
          selectedId={edgeMode}
          items={IMAGE2_EDGE_MODES.map(mode => ({ id: mode, label: t(`edge.${mode}`) }))}
          onOpenChange={(next) => { setOpen(next ? 'edge' : null) }}
          onSelect={(id) => {
            actions.setEdgeMode(id as Image2ModeState['edgeMode'])
            setOpen(null)
          }}
        />
      ) : null}
      {lockedAspect === undefined ? (
        <QuickMenu
          open={open === 'ratio'}
          label={t('control.ratio')}
          value={aspectRatio}
          icon={<RatioGlyph ratio={aspectRatio} />}
          selectedId={aspectRatio}
          items={IMAGE2_ASPECT_RATIOS.map(ratio => ({
            id: ratio,
            label: ratio,
            icon: <RatioGlyph ratio={ratio} />,
          }))}
          onOpenChange={(next) => { setOpen(next ? 'ratio' : null) }}
          onSelect={(id) => {
            recordUiAction('image2', 'aspect-ratio', id)
            actions.setAspectRatio(id as Image2ModeState['aspectRatio'])
            setOpen(null)
          }}
        />
      ) : (
        <StudioControlButton
          label={t('control.ratio')}
          icon={<RatioGlyph ratio={lockedAspect} />}
        >
          {lockedAspect}
        </StudioControlButton>
      )}
      {lockedVariants === undefined ? (
        <QuickMenu
          open={open === 'variants'}
          label={t('control.variants')}
          value={t('control.variants.value', { count: variants })}
          icon={<IconCopyOutlineRegular size={14} />}
          selectedId={String(variants)}
          items={entitlements.variants.map(count => ({
            id: String(count),
            label: t('control.variants.value', { count }),
          }))}
          onOpenChange={(next) => { setOpen(next ? 'variants' : null) }}
          onSelect={(id) => {
            actions.setVariants(Number(id) as Image2ModeState['variants'])
            setOpen(null)
          }}
        />
      ) : (
        <StudioControlButton
          label={t('control.variants')}
          icon={<IconCopyOutlineRegular size={14} />}
        >
          {t('control.variants.value', { count: lockedVariants })}
        </StudioControlButton>
      )}
      <StudioControlButton
        label={t('history.open')}
        tone="secondary"
        collapsible
        icon={<IconClockOutlineRegular size={14} />}
        onClick={() => { actions.setHistoryOpen(true) }}
      >
        {t('history.open')}
      </StudioControlButton>
    </StudioControlBar>
  )
}

function QuickMenu({
  open, label, value, icon, spark = false, selectedId, selectedIds, items, onOpenChange, onSelect,
}: {
  open: boolean
  label: string
  value: string
  icon: ReactNode
  spark?: boolean | undefined
  selectedId?: string
  selectedIds?: readonly string[]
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
      selectedIds={selectedIds}
      items={items}
      onSelect={onSelect}
      onClose={() => { onOpenChange(false) }}
      anchor={(
        <StudioControlButton
          label={label}
          icon={icon}
          spark={spark}
          expanded={open}
          onClick={() => { onOpenChange(!open) }}
        >
          {value}
        </StudioControlButton>
      )}
    />
  )
}
