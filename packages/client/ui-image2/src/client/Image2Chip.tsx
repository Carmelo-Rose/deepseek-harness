import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  IconCopyOutlineRegular, IconFullscreenOutlineRegular, IconImageOutlineRegular, IconSlidersTwoOutlineRegular,
  IconLayersOutlineRegular, IconSparkleRegular, Menu, ModeChip,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { EncodedImageAttachment, ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { Image2Effort, Image2HdSize, Image2LogoOperation, Image2ModelChoice, Image2ReferenceModelChoice } from '@deepseek-ai/dsh-image2-mode/types'
import {
  IMAGE2_MINISO_LOGO_OPERATION, IMAGE2_MINISO_LOGO_TEMPLATE_ID, IMAGE2_REMOVE_LOGO_OPERATION,
  image2SelectionForNewRun, image2SupportsBackground, isImage2LogoOperation, resolveImage2Model,
} from '@deepseek-ai/dsh-image2-mode/types'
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
import { image2QualityTierLabel, image2SelectEffort, image2SelectModel, image2SelectQuality } from './models.ts'
import { RatioGlyph } from './RatioGlyph.tsx'
import type { Image2SubjectBlock } from './subjects.ts'
import type { createImage2Store, Image2ModeState } from './stores.ts'
import type { Image2SavedTemplatesState } from './saved-templates.ts'
import { TemplateCardThumb } from './Image2Templates.tsx'
import { image2TemplateCard, image2TemplateCards, type Image2TemplateCard } from './template-cards.ts'
import {
  applyImage2Template, IMAGE2_EDGE_MODES, image2Template, type Image2Template,
} from './templates.ts'
import { encodeLayerImage, useImage2Layers, type SplitImage2Layers } from './Image2Layers.tsx'
import css from './Image2Chip.module.css'

/** Injected face of the Image2 composer chip. */
export interface Image2ChipInjected {
  /** Decompose a selected upload in this Session. */
  splitLayers?: SplitImage2Layers | undefined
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

type OpenMenu = 'template' | 'model' | 'quality' | 'edge' | 'ratio' | 'variants' | 'background' | 'logo' | null

function image2LogoOperationTranslationKey(operation: Image2LogoOperation):
  'logoTemplate.operation.miniso-logo' | 'logoTemplate.operation.remove-logo' {
  return operation === IMAGE2_MINISO_LOGO_OPERATION
    ? 'logoTemplate.operation.miniso-logo'
    : 'logoTemplate.operation.remove-logo'
}

const IMAGE2_LOGO_OPERATIONS = [
  IMAGE2_MINISO_LOGO_OPERATION,
  IMAGE2_REMOVE_LOGO_OPERATION,
] as const satisfies readonly Image2LogoOperation[]

/** Footer row id in the model menu: toggle parallel reference-model runs. */
const INCLUDE_REFERENCE_MODELS_ID = 'include-reference-models'
const REFERENCE_MODEL_PREFIX = 'reference-model:'

/**
 * The Image2 composer tool chip. Idle it is one segment naming the mode;
 * focused it exposes the template target and the model/quality/aspect/count
 * parameters, alongside the shared exit control, all on one ModeChip in the
 * composer tool row.
 */
export function Image2Chip({
  useStore, actions, inputActions: baseInputActions, useInput, useToolFocus, useProjection,
  setPresentation, registerSubmitInterceptor, releaseDraftAttachment, imageAttachmentIds, setFocus,
  setPlaceholder, setSubjectBlock, dropSubjectsOfImage, submit, endSubjectSend, useSavedTemplates, registerActivation,
  loadImage, useModelStatus, splitLayers, recordUiAction = () => undefined, t,
}: Image2ChipProps) {
  // inputActions may be absent until the session input kit attaches.
  const inputActions = baseInputActions as (typeof baseInputActions) | undefined
  const focusedId = useToolFocus(id => id)
  const active = focusedId === IMAGE2_TOOL_ID
  const templateId = useStore(s => s.templateId)
  const logoOperation = useStore(s => s.logoOperation ?? IMAGE2_MINISO_LOGO_OPERATION)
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
  // Permitted option sets for this account. Absent projection = unrestricted,
  // so a composition without an entitlement policy renders every menu whole.
  const entitlements = image2EntitlementsOf(useProjection('entitlements'))
  const canSplitLayers = splitLayers !== undefined
    && isImage2SelectionPermitted({ model: 'nano-banana-3', quality: 'hd', size: '2K' }, entitlements)
  const layerFileInput = useRef<HTMLInputElement>(null)
  const layerFlow = useImage2Layers(loadImage, t)
  const availableReferences = image2PermittedReferenceChoices(model.model, entitlements)
  const selectedReferences = availableReferences.filter(choice => storedReferenceModels === null || storedReferenceModels.includes(choice))
  const referenceCount = selectedReferences.length
  const includeReferenceModels = storedIncludeReferenceModels && referenceCount > 0
  useEffect(() => {
    if (storedIncludeReferenceModels && availableReferences.length === 0) actions.setIncludeReferenceModels(false)
    if (storedReferenceModels !== null) {
      const allowed = storedReferenceModels.filter(choice => entitlements.referenceModels.includes(choice)
        && (choice !== 'gpt-image-2.6' || entitlements.hdSizes.includes('1K'))
        && (choice !== 'nano-banana-2.1' || entitlements.hdSizes.includes('2K')))
      if (allowed.length !== storedReferenceModels.length) {
        actions.setReferenceModels(allowed)
        if (allowed.length === 0) actions.setIncludeReferenceModels(false)
      }
    }
  }, [storedIncludeReferenceModels, storedReferenceModels, availableReferences.length, entitlements, actions])
  // A stored selection can outlive the entitlement that allowed it — a
  // downgraded account still has last week's model in local storage — or name
  // a size the model no longer lists. Rewrite that size to the model's own
  // default before falling back to another model. Clamping here and not in
  // the store is deliberate: the permitted set is per-account session state
  // the store cannot see, and bumping the persist key would reset every
  // account's preference to fix a few.
  useEffect(() => {
    const offered = model.quality !== 'hd'
      || IMAGE2_MODEL_CAPABILITIES[model.model].hdSizes.includes(model.size)
    const candidate = offered ? model : image2SelectQuality(model, model.size)
    if (candidate !== storedModel && isImage2SelectionPermitted(candidate, entitlements)) {
      actions.setModel(candidate)
    } else if (!isImage2SelectionPermitted(candidate, entitlements)) {
      const fallback = image2FallbackSelection(entitlements)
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
  // Only the facts the Send interceptor reads; the ref exists so the
  // interceptor registration does not re-run on every parameter change.
  const template = image2TemplateCard(cards, templateId)
  type Image2SendState = Pick<Image2ModeState, 'model' | 'includeReferenceModels' | 'referenceModels' | 'aspectRatio' | 'variants' | 'edgeMode'>
    & { active: boolean; template: Image2TemplateCard | undefined; transparentReady: boolean; logoOperation: Image2LogoOperation }
  const sendState: Image2SendState = {
    active, template, model, includeReferenceModels, referenceModels: storedReferenceModels, aspectRatio, variants, edgeMode, logoOperation,
    transparentReady: model.background === 'transparent' && image2SupportsBackground(model)
      && isImage2SelectionPermitted(model, entitlements),
  }
  const stateRef = useRef(sendState)
  stateRef.current = sendState
  const structured = template?.structuredMode !== undefined
  const logoTemplate = templateId === IMAGE2_MINISO_LOGO_TEMPLATE_ID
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

  // Subjects are live only while this chip owns a free-form composer: a
  // structured template has two named slots and no third implicit reference,
  // and outside Image2 a subject chip has nobody to compile it.
  useEffect(() => {
    setSubjectBlock(!active ? 'inactive' : structured || logoTemplate ? 'structured' : undefined)
    return () => { setSubjectBlock('inactive') }
  }, [active, structured, logoTemplate, setSubjectBlock])

  // A reference image leaving the rail takes its subjects — and their chips —
  // with it, so the draft never keeps a `@name` whose picture is gone. A
  // committed send clears the rail through this same path.
  const previousImageIds = useRef<readonly DraftAttachmentId[]>(imageIds)
  useEffect(() => {
    const gone = previousImageIds.current.filter(id => !imageIds.includes(id))
    previousImageIds.current = imageIds
    for (const id of gone) dropSubjectsOfImage(id)
  }, [imageIds, dropSubjectsOfImage])

  useEffect(() => {
    if (!active) setPresentation({ kind: 'rail' })
    else if (structured) setPresentation({ kind: 'structured' })
    else if (logoTemplate) setPresentation({ kind: 'rail' })
    else setPresentation({ kind: 'rail', maxImages: IMAGE2_MAX_IMAGES - baseSlots })
    return () => { setPresentation({ kind: 'rail' }) }
  }, [active, setPresentation, structured, logoTemplate, baseSlots])

  useEffect(() => {
    return registerSubmitInterceptor(async (request) => {
      const state = stateRef.current
      if (request.composerFocus !== undefined && request.composerFocus.id !== IMAGE2_TOOL_ID) return null
      // The chip codec marked each of these subjects "being sent" before the
      // rail-clear; the finally releases the marks whatever this attempt does.
      // Callers may omit `references` (at runtime it arrives undefined); default it here.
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
        if (selected?.kind === 'builtin' && selected.id === 'tpl-transparent' && !state.transparentReady) {
          return { kind: 'error', text: t('submit.error.transparentUnavailable') }
        }
        const builtin = image2Template(selected?.id)
        const operation = selected?.id === IMAGE2_MINISO_LOGO_TEMPLATE_ID ? state.logoOperation : undefined
        const prompt = operation === IMAGE2_MINISO_LOGO_OPERATION ? (builtin?.prompt ?? '')
          : operation === IMAGE2_REMOVE_LOGO_OPERATION ? t('logoTemplate.operation.remove-logo')
            : request.text.trim() === '' ? (selected?.prompt ?? '') : request.text
        if (prompt.trim() === '') {
          return { kind: 'error', text: t('submit.error.promptRequired') }
        }
        if (selected?.structuredMode !== undefined && requestImageIds.length !== 2) {
          return { kind: 'error', text: t('submit.error.structuredImages') }
        }
        if (selected?.minImages !== undefined && requestImageIds.length < selected.minImages) {
          return { kind: 'error', text: t('submit.error.minImages', { count: selected.minImages }) }
        }
        // A blank draft filled from the template carries no chips of its own.
        const fromTemplate = operation !== undefined || request.text.trim() === ''
        // The template track is an empty state: a committed submit retires it
        // right away, without waiting for the vendor run to settle. Templates
        // stay reachable from the chip's template menu.
        actions.markGenerated()
        const baseImages = builtin?.baseImages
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
          ...operation === undefined ? {} : { logoOperation: operation },
          ...selected === undefined ? {} : {
            inspiration: { id: selected.id, origin: selected.kind, name: selected.title },
          },
          ...edgeMasters !== undefined
            ? { edge: { mode: state.edgeMode, masters: edgeMasters } }
            : baseImages === undefined || baseImages.length === 0 ? {} : { baseImages },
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

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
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

  const templateItems: MenuEntry[] = cards.map(card => ({
    id: card.id,
    icon: <TemplateCardThumb card={card} loadImage={loadImage} className={css.menuThumb} />,
    label: (
      <span className={css.menuCopy}>
        <span className={css.menuTitle}>{card.title}</span>
        <span className={css.menuDesc}>{card.description ?? t('template.savedTag')}</span>
      </span>
    ),
  }))

  return (
    <>
      <ModeChip focused>
        <Menu
          open={open === 'template'}
          portal
          side="top"
          listClassName={css.templateMenu}
          selectedId={templateId ?? undefined}
          items={templateItems}
          footer={[
            { id: 'manage', label: t('template.manage.open') },
            { id: 'history', label: t('history.open') },
            ...canSplitLayers ? [{ id: 'split-layers', label: t('layers.upload') }] : [],
          ]}
          onSelect={(id) => {
            if (id === 'split-layers') {
              setOpen(null)
              layerFileInput.current?.click()
              return
            }
            if (id === 'history' || id === 'manage') {
              if (id === 'history') actions.setHistoryOpen(true)
              else actions.setTemplatesOpen(true)
              setOpen(null)
              return
            }
            const next = image2TemplateCard(cards, id)
            /* v8 ignore next -- menu ids are the track's cards plus the two footer entries */
            if (next === undefined) return
            applyImage2Template(next, {
              setTemplateId: actions.setTemplateId,
              setAspectRatio: actions.setAspectRatio,
              setModel: actions.setModel,
              setVariants: actions.setVariants,
              setDraft: (prompt: string) => { inputActions?.setDraft(prompt) },
            })
            setOpen(null)
          }}
          onClose={() => { setOpen(null) }}
          anchor={(
            <ModeChip.Segment
              kind="target"
              label={t('control.template')}
              icon={<IconSparkleRegular size={14} />}
              expanded={open === 'template'}
              onClick={() => { setOpen(current => current === 'template' ? null : 'template') }}
            >
              {template?.title ?? t('chip.label')}
            </ModeChip.Segment>
          )}
        />
        {!logoTemplate && (<>
          <span className={css.modelChipWrap}>
            <Menu
              open={open === 'model'}
              portal
              side="top"
              compact
              listClassName={css.modelMenu}
              selectedIds={[
                ...(model.effort !== undefined
                  ? [model.model, `${model.model}:${model.effort}`]
                  // No stored effort is `auto` for a route whose flyout lists it.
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
                // A plain click always selects the model on its own (carrying the
                // current effort across when the target's own tier list still takes
                // it, per `image2SelectModel`/`axesFor`) — hovering a model with
                // tiers of its own additionally opens a flyout to set one explicitly.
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
                  if (!availableReferences.includes(choice)) return
                  // Null means the checks visible for this primary. Removing the last
                  // of those keeps ids saved for other primaries. An empty list is
                  // the explicit no-reference selection and turns the toggle off.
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
                <ModeChip.Segment
                  kind="param"
                  label={t('control.model')}
                  icon={<IconSparkleRegular size={14} />}
                  expanded={open === 'model'}
                  onClick={() => { setOpen(current => current === 'model' ? null : 'model') }}
                >
                  {t(`model.${model.model}`)}
                  {selectedStatus === 'maintenance' || selectedStatus === 'unknown' ? ` · ${t(`status.${selectedStatus}`)}` : ''}
                </ModeChip.Segment>
              )}
            />
            {includeReferenceModels ? (
              <span className={css.referenceBadge} aria-hidden="true">+{referenceCount}</span>
            ) : null}
          </span>
          <QuickMenu
            open={open === 'quality'}
            label={t('control.quality')}
            value={image2QualityTierLabel(model.quality === 'standard' ? 'standard' : model.size, t, model.model)}
            icon={<IconFullscreenOutlineRegular />}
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
          {model.model === 'nano-banana-3' && (
            <QuickMenu
              open={open === 'background'}
              label={t('control.background')}
              icon={<IconLayersOutlineRegular />}
              value={t(model.background === 'transparent' ? 'background.transparent' : 'background.auto')}
              selectedId={model.background ?? 'auto'}
              items={[
                { id: 'auto', label: t('background.auto') },
                { id: 'transparent', label: t('background.transparent') },
              ]}
              onOpenChange={(next) => { setOpen(next ? 'background' : null) }}
              onSelect={(id) => {
                const { background: _background, ...base } = model
                actions.setModel(id === 'transparent' ? { ...base, background: 'transparent' } : base)
                setOpen(null)
              }}
            />
          )}
          {hasEdgeChoice ? (
            <QuickMenu
              open={open === 'edge'}
              label={t('control.edge')}
              value={t(`edge.${edgeMode}`)}
              icon={<IconSlidersTwoOutlineRegular />}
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
            <ModeChip.Segment
              kind="param"
              label={t('control.ratio')}
              icon={<RatioGlyph ratio={lockedAspect} />}
            >
              {lockedAspect}
            </ModeChip.Segment>
          )}
        </>)}
        {logoTemplate && (
          <>
            <QuickMenu
              open={open === 'logo'}
              label={t('logoTemplate.operation.label')}
              value={t(image2LogoOperationTranslationKey(logoOperation))}
              selectedId={logoOperation}
              items={IMAGE2_LOGO_OPERATIONS.map(id => ({
                id,
                label: id === IMAGE2_REMOVE_LOGO_OPERATION && saved.logoRemovalAvailable !== true
                  ? t('logoTemplate.operation.unavailable') : t(image2LogoOperationTranslationKey(id)),
                disabled: id === IMAGE2_REMOVE_LOGO_OPERATION && saved.logoRemovalAvailable !== true,
              }))}
              onOpenChange={(next) => { setOpen(next ? 'logo' : null) }}
              onSelect={(id) => {
                if (!isImage2LogoOperation(id)) return
                actions.setLogoOperation(id)
                inputActions?.setDraft(t(image2LogoOperationTranslationKey(id)))
                setOpen(null)
              }}
            />
            <span className={css.logoCount} aria-live="polite">
              {t('logoTemplate.count', { count: imageIds.length })}
            </span>
          </>
        )}
        {!logoTemplate && (lockedVariants === undefined ? (
          <QuickMenu
            open={open === 'variants'}
            label={t('control.variants')}
            value={t('control.variants.value', { count: variants })}
            icon={<IconCopyOutlineRegular />}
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
          <ModeChip.Segment
            kind="param"
            label={t('control.variants')}
            icon={<IconCopyOutlineRegular />}
          >
            {t('control.variants.value', { count: lockedVariants })}
          </ModeChip.Segment>
        ))}
        <ModeChip.Exit
          label={t('chip.on.aria')}
          onClick={() => {
            setOpen(null)
            setFocus(null)
          }}
        />
      </ModeChip>
      {canSplitLayers && (
        <input type="file" hidden ref={layerFileInput} accept="image/png,image/jpeg,image/webp" onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file === undefined) return
          layerFlow.start(async () => {
            const upload = await encodeLayerImage(file).catch(() => { throw new Error(t('layers.invalidUpload')) })
            return await splitLayers(upload)
          })
        }} />
      )}
      {layerFlow.dialog}
    </>
  )
}

function QuickMenu({
  open, label, value, icon, selectedId, selectedIds, items, onOpenChange, onSelect,
}: {
  open: boolean
  label: string
  value: string
  icon?: ReactNode
  selectedId?: string
  /** Independent option groups (e.g. a model row plus its own tier) — checked alongside `selectedId`. */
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
