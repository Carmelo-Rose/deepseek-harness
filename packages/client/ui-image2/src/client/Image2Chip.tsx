import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  IconCloseOutlineRegular, IconCopyOutlineRegular, IconFullscreenOutlineRegular, IconImageOutlineRegular,
  IconSlidersTwoOutlineRegular, IconSparkleRegular, Menu, ModeChip,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { EncodedImageAttachment, ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type {
  Image2Effort, Image2HdSize, Image2InspirationUse, Image2LogoOperation, Image2ModelChoice,
  Image2ReferenceModelChoice,
} from '@deepseek-ai/dsh-image2-mode/types'
import {
  IMAGE2_MINISO_LOGO_OPERATION, IMAGE2_MINISO_LOGO_TEMPLATE_ID, IMAGE2_REMOVE_LOGO_OPERATION,
  IMAGE2_TRANSPARENT_MODEL, IMAGE2_TRANSPARENT_TEMPLATE_ID,
  image2SelectionForNewRun, isImage2LogoOperation, resolveImage2Model,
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
  image2SelectPermittedModel, image2TransparentModelChoices, isImage2SelectionPermitted,
} from './entitlements.ts'
import {
  image2QualityTierLabel, image2SelectEffort, image2SelectModel, image2SelectQuality, image2SelectTransparentModel,
} from './models.ts'
import { RatioGlyph } from './RatioGlyph.tsx'
import type { Image2SubjectBlock } from './subjects.ts'
import type { createImage2Store, Image2ModeState } from './stores.ts'
import type { Image2SavedTemplatesState } from './saved-templates.ts'
import { TemplateCardThumb } from './Image2Templates.tsx'
import { image2TemplateCard, image2TemplateCards, type Image2TemplateCard } from './template-cards.ts'
import {
  applyImage2Template, IMAGE2_EDGE_MODES, image2Template, type Image2Template,
} from './templates.ts'
import css from './Image2Chip.module.css'

/** Injected face of the Image2 composer chip. */
export interface Image2ChipInjected {
  setPresentation: (presentation: ComposerAttachmentPresentation) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  releaseDraftAttachment: (id: DraftAttachmentId) => void
  /** Keep only image-kind ids from the current generic attachment draft. */
  imageAttachmentIds: (ids: readonly DraftAttachmentId[]) => readonly DraftAttachmentId[]
  /** Serialize one composer image and submit it as a persisted layer split. */
  splitLayerDraft: (
    id: DraftAttachmentId,
    instruction: string,
  ) => Promise<{ ok: true } | { ok: false; message: string }>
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
    inspiration?: Image2InspirationUse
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

type OpenMenu = 'template' | 'model' | 'quality' | 'edge' | 'ratio' | 'variants' | 'logo' | null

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
  splitLayerDraft, setPlaceholder, setSubjectBlock, dropSubjectsOfImage, submit, endSubjectSend, useSavedTemplates, registerActivation,
  loadImage, useModelStatus, recordUiAction = () => undefined, t,
}: Image2ChipProps) {
  // inputActions may be absent until the session input kit attaches.
  const inputActions = baseInputActions as (typeof baseInputActions) | undefined
  const focusedId = useToolFocus(id => id)
  const active = focusedId === IMAGE2_TOOL_ID
  const templateId = useStore(s => s.templateId)
  const transparentTemplate = templateId === IMAGE2_TRANSPARENT_TEMPLATE_ID
  const logoOperation = useStore(s => s.logoOperation ?? IMAGE2_MINISO_LOGO_OPERATION)
  const storedModel = useStore(s => s.model)
  const vendorStatus = useModelStatus(snapshot => snapshot)
  const storedIncludeReferenceModels = useStore(s => s.includeReferenceModels)
  const storedReferenceModels = useStore(s => s.referenceModels)
  const aspectRatio = useStore(s => s.aspectRatio)
  const variants = useStore(s => s.variants)
  const edgeMode = useStore(s => s.edgeMode)
  const draftHasContent = useInput(state => state.draft.trim() !== '')
  const attachmentIds = useInput(state => state.attachmentIds)
  const imageIds = imageAttachmentIds(attachmentIds)
  // Permitted option sets for this account. Absent projection = unrestricted,
  // so a composition without an entitlement policy renders every menu whole.
  const entitlements = image2EntitlementsOf(useProjection('entitlements'))
  const modelChoices = transparentTemplate ? image2TransparentModelChoices(entitlements) : entitlements.models
  const migratedModel = image2SelectionForNewRun(storedModel)
  let model
  if (!transparentTemplate) model = migratedModel
  else if (modelChoices.includes(migratedModel.model)) model = image2SelectTransparentModel(migratedModel, migratedModel.model)
  else model = IMAGE2_TRANSPARENT_MODEL
  const availableReferences = transparentTemplate ? [] : image2PermittedReferenceChoices(model.model, entitlements)
  const selectedReferences = availableReferences.filter(choice => storedReferenceModels === null || storedReferenceModels.includes(choice))
  const referenceCount = selectedReferences.length
  const includeReferenceModels = storedIncludeReferenceModels && referenceCount > 0
  useEffect(() => {
    if (transparentTemplate) return
    if (storedIncludeReferenceModels && availableReferences.length === 0) actions.setIncludeReferenceModels(false)
    if (storedReferenceModels !== null) {
      const allowed = storedReferenceModels.filter(choice => entitlements.referenceModels.includes(choice))
      if (allowed.length !== storedReferenceModels.length) {
        actions.setReferenceModels(allowed)
        if (allowed.length === 0) actions.setIncludeReferenceModels(false)
      }
    }
  }, [transparentTemplate, storedIncludeReferenceModels, storedReferenceModels, availableReferences.length, entitlements, actions])
  // A stored route may outlive its entitlement or a listed size. The
  // template's dedicated route stays available when ordinary access narrows.
  useEffect(() => {
    if (transparentTemplate) {
      if (model !== storedModel) actions.setModel(model)
    } else {
      const candidate = model.quality === 'hd' && !IMAGE2_MODEL_CAPABILITIES[model.model].hdSizes.includes(model.size)
        ? image2SelectQuality(model, model.size)
        : model
      const next = isImage2SelectionPermitted(candidate, entitlements) ? candidate : image2FallbackSelection(entitlements)
      if (next !== undefined && next !== storedModel) actions.setModel(next)
    }
    const lockedVariants = image2Template(templateId)?.variants
    if (templateId === 'tpl-viral-hero' && aspectRatio !== '1:1') actions.setAspectRatio('1:1')
    if (lockedVariants !== undefined) {
      if (variants !== lockedVariants) actions.setVariants(lockedVariants)
      return
    }
    const clamped = image2ClampVariants(variants, entitlements)
    if (clamped !== undefined && clamped !== variants) actions.setVariants(clamped)
  }, [model, storedModel, variants, aspectRatio, entitlements, actions, templateId, transparentTemplate])
  const saved = useSavedTemplates(state => state)
  const cards = useMemo(
    () => image2TemplateCards({ saved: saved.items, order: saved.order, t }),
    [saved.items, saved.order, t],
  )
  const [open, setOpen] = useState<OpenMenu>(null)
  const previewModel = (choice: Image2ModelChoice) => transparentTemplate
    ? image2SelectTransparentModel(model, choice)
    : image2SelectModel(model, choice)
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
    & { active: boolean; template: Image2TemplateCard | undefined; logoOperation: Image2LogoOperation }
  const sendState: Image2SendState = {
    active, template, model, includeReferenceModels, aspectRatio, variants, edgeMode, logoOperation,
    referenceModels: transparentTemplate ? null : storedReferenceModels,
  }
  const stateRef = useRef(sendState)
  stateRef.current = sendState
  const structured = template?.structuredMode !== undefined
  const layerSplitTemplate = template?.operation === 'split-layers'
  const logoTemplate = templateId === IMAGE2_MINISO_LOGO_TEMPLATE_ID
  const baseSlots = (image2Template(templateId)?.baseImages?.length ?? 0) === 0 ? 0 : 1
  const lockedVariants = image2Template(templateId)?.variants
  const hasEdgeChoice = image2Template(templateId)?.edgeMasters !== undefined
  const lockedAspect = templateId === 'tpl-viral-hero' ? '1:1' as const : undefined
  const activate = useCallback(() => { setFocus(IMAGE2_TOOL_ID) }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  useEffect(() => {
    if (!active) setPlaceholder(null)
    else if (layerSplitTemplate) setPlaceholder(t('layers.placeholder'))
    else setPlaceholder(t('placeholder.generate'))
    return () => { setPlaceholder(null) }
  }, [active, layerSplitTemplate, setPlaceholder, t])

  // Subjects are live only while this chip owns a free-form composer: a
  // structured template has two named slots and no third implicit reference,
  // and outside Image2 a subject chip has nobody to compile it.
  useEffect(() => {
    if (!active) setSubjectBlock('inactive')
    else if (structured || logoTemplate || layerSplitTemplate) setSubjectBlock('structured')
    else setSubjectBlock(undefined)
    return () => { setSubjectBlock('inactive') }
  }, [active, structured, logoTemplate, layerSplitTemplate, setSubjectBlock])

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
    else if (layerSplitTemplate) setPresentation({ kind: 'rail', maxImages: 1, requiresImage: true })
    else setPresentation({ kind: 'rail', maxImages: IMAGE2_MAX_IMAGES - baseSlots })
    return () => { setPresentation({ kind: 'rail' }) }
  }, [active, setPresentation, structured, logoTemplate, layerSplitTemplate, baseSlots])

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
        if (selected?.operation === 'split-layers') {
          const instruction = request.text.trim()
          if (instruction === '') {
            return { kind: 'error', text: t('submit.error.promptRequired') }
          }
          if (requestImageIds.length !== 1) {
            return { kind: 'error', text: t('submit.error.layerImageCount') }
          }
          const layerImageId = requestImageIds[0]
          if (layerImageId === undefined) {
            return { kind: 'error', text: t('submit.error.layerImageCount') }
          }
          const outcome = await splitLayerDraft(layerImageId, instruction)
          if (!outcome.ok) return { kind: 'error', text: outcome.message }
          actions.markGenerated()
          releaseDraftAttachment(layerImageId)
          committed = true
          return { kind: 'success' }
        }
        const builtin = image2Template(selected?.id)
        const operation = selected?.id === IMAGE2_MINISO_LOGO_TEMPLATE_ID ? state.logoOperation : undefined
        let prompt: string
        if (operation === IMAGE2_MINISO_LOGO_OPERATION) prompt = builtin?.prompt ?? ''
        else if (operation === IMAGE2_REMOVE_LOGO_OPERATION) prompt = t('logoTemplate.operation.remove-logo')
        else if (request.text.trim() === '') prompt = selected?.prompt ?? ''
        else prompt = request.text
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
        let edgeOrBaseImages
        if (edgeMasters !== undefined) edgeOrBaseImages = { edge: { mode: state.edgeMode, masters: edgeMasters } }
        else if (baseImages === undefined || baseImages.length === 0) edgeOrBaseImages = {}
        else edgeOrBaseImages = { baseImages }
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
          ...edgeOrBaseImages,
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
  }, [actions, endSubjectSend, imageAttachmentIds, registerSubmitInterceptor, releaseDraftAttachment, splitLayerDraft, submit, t])

  const closeMenu = useCallback((): void => { setOpen(null) }, [])
  const qualityOpenChange = useCallback((next: boolean): void => { setOpen(next ? 'quality' : null) }, [])
  const qualitySelect = useCallback((id: string): void => {
    actions.setModel(image2SelectQuality(model, id as 'standard' | Image2HdSize))
    setOpen(null)
  }, [actions, model])
  const templateSelect = useCallback((id: string): void => {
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
      draftHasContent,
    })
    setOpen(null)
  }, [actions, cards, draftHasContent, inputActions])
  const toggleTemplate = useCallback((): void => {
    setOpen(current => current === 'template' ? null : 'template')
  }, [])
  const modelSelect = useCallback((id: string): void => {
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
    const choice = (sep === -1 ? id : id.slice(0, sep)) as Image2ModelChoice
    if (!modelChoices.includes(choice)) return
    const next = transparentTemplate
      ? image2SelectTransparentModel(model, choice)
      : image2SelectPermittedModel(model, choice, entitlements)
    actions.setModel(sep === -1 ? next : image2SelectEffort(next, id.slice(sep + 1) as Image2Effort))
    setOpen(null)
  }, [actions, availableReferences, entitlements, includeReferenceModels, model, modelChoices,
    referenceCount, storedReferenceModels, transparentTemplate])
  const toggleModel = useCallback((): void => {
    setOpen(current => current === 'model' ? null : 'model')
  }, [])
  const clearBackground = useCallback((): void => {
    actions.clearTransparency()
    setOpen(null)
  }, [actions])
  const edgeOpenChange = useCallback((next: boolean): void => { setOpen(next ? 'edge' : null) }, [])
  const edgeSelect = useCallback((id: string): void => {
    actions.setEdgeMode(id as Image2ModeState['edgeMode'])
    setOpen(null)
  }, [actions])
  const ratioOpenChange = useCallback((next: boolean): void => { setOpen(next ? 'ratio' : null) }, [])
  const ratioSelect = useCallback((id: string): void => {
    recordUiAction('image2', 'aspect-ratio', id)
    actions.setAspectRatio(id as Image2ModeState['aspectRatio'])
    setOpen(null)
  }, [actions, recordUiAction])
  const logoOpenChange = useCallback((next: boolean): void => { setOpen(next ? 'logo' : null) }, [])
  const logoSelect = useCallback((id: string): void => {
    if (!isImage2LogoOperation(id)) return
    actions.setLogoOperation(id)
    inputActions?.setDraft(t(image2LogoOperationTranslationKey(id)))
    setOpen(null)
  }, [actions, inputActions, t])
  const variantsOpenChange = useCallback((next: boolean): void => { setOpen(next ? 'variants' : null) }, [])
  const variantsSelect = useCallback((id: string): void => {
    actions.setVariants(Number(id) as Image2ModeState['variants'])
    setOpen(null)
  }, [actions])
  const exitChip = useCallback((): void => {
    setOpen(null)
    if (transparentTemplate) actions.clearTransparency()
    if (layerSplitTemplate) {
      actions.setTemplateId(null)
      inputActions?.setDraft('')
    }
    setFocus(null)
  }, [actions, inputActions, layerSplitTemplate, setFocus, transparentTemplate])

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

  let qualityControl
  if (transparentTemplate) {
    qualityControl = (
      <ModeChip.Segment kind="param" label={t('control.quality')} icon={<IconFullscreenOutlineRegular size={14} />}>
        {t('quality.hd', { size: '4K' })}
      </ModeChip.Segment>
    )
  } else {
    qualityControl = (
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
        onOpenChange={qualityOpenChange}
        onSelect={qualitySelect}
      />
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
        ]}
        onSelect={templateSelect}
        onClose={closeMenu}
        anchor={(
          <ModeChip.Segment
            kind="target"
            label={t('control.template')}
            icon={<IconSparkleRegular size={14} />}
            expanded={open === 'template'}
            onClick={toggleTemplate}
          >
            {transparentTemplate ? t('chip.label') : (template?.title ?? t('chip.label'))}
          </ModeChip.Segment>
        )}
      />
      {!logoTemplate && !layerSplitTemplate && (<>
        <span className={css.modelChipWrap}>
          <Menu
            open={open === 'model'}
            portal
            side="top"
            compact
            listClassName={css.modelMenu}
            selectedIds={[
              ...(() => {
                const effort = 'effort' in model ? model.effort : undefined
                if (effort !== undefined) return [model.model, `${model.model}:${effort}`]
                // No stored effort is `auto` for a route whose flyout lists it.
                if (IMAGE2_MODEL_EFFORT_TIERS[model.model].includes('auto')) return [model.model, `${model.model}:auto`]
                return [model.model]
              })(),
              ...(includeReferenceModels ? [INCLUDE_REFERENCE_MODELS_ID] : []),
              ...selectedReferences.map(choice => `${REFERENCE_MODEL_PREFIX}${choice}`),
            ]}
            items={modelChoices.map((choice) => {
              const status = statusOf(previewModel(choice))
              const tiers = IMAGE2_MODEL_EFFORT_TIERS[choice]
              let statusTag: ReactNode = null
              if (status === 'maintenance') {
                statusTag = <span className={css.maintenanceTag}>{t('status.maintenance')}</span>
              } else if (status === 'unknown') {
                statusTag = <span className={css.menuDesc}>{t('status.unknown')}</span>
              }
              return {
                id: choice,
                label: (
                  <span className={css.modelLabel}>
                    {t(`model.${choice}`)}
                    {statusTag}
                  </span>
                ),
                disabled: status === 'maintenance',
                ...status !== 'maintenance' && tiers.length > 0 ? {
                  selectableWithSubmenu: true,
                  submenu: tiers.map(tier => ({
                    id: `${choice}:${tier}`,
                    label: t(`effort.${tier}`),
                  })),
                } : {},
              }
            })}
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
            onSelect={modelSelect}
            onClose={closeMenu}
            anchor={(
              <ModeChip.Segment
                kind="param"
                label={t('control.model')}
                icon={<IconSparkleRegular size={14} />}
                expanded={open === 'model'}
                onClick={toggleModel}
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
        {qualityControl}
        {model.background === 'transparent' && !transparentTemplate && (
          <ModeChip.Segment
            kind="param"
            label={t('background.clear')}
            icon={<IconCloseOutlineRegular size={14} />}
            onClick={clearBackground}
          >
            {t('background.transparent')}
          </ModeChip.Segment>
        )}
        {hasEdgeChoice ? (
          <QuickMenu
            open={open === 'edge'}
            label={t('control.edge')}
            value={t(`edge.${edgeMode}`)}
            icon={<IconSlidersTwoOutlineRegular size={14} />}
            selectedId={edgeMode}
            items={IMAGE2_EDGE_MODES.map(mode => ({ id: mode, label: t(`edge.${mode}`) }))}
            onOpenChange={edgeOpenChange}
            onSelect={edgeSelect}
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
            onOpenChange={ratioOpenChange}
            onSelect={ratioSelect}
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
            onOpenChange={logoOpenChange}
            onSelect={logoSelect}
          />
          <span className={css.logoCount} aria-live="polite">
            {t('logoTemplate.count', { count: imageIds.length })}
          </span>
        </>
      )}
      {!logoTemplate && !layerSplitTemplate && (lockedVariants === undefined ? (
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
          onOpenChange={variantsOpenChange}
          onSelect={variantsSelect}
        />
      ) : (
        <ModeChip.Segment
          kind="param"
          label={t('control.variants')}
          icon={<IconCopyOutlineRegular size={14} />}
        >
          {t('control.variants.value', { count: lockedVariants })}
        </ModeChip.Segment>
      ))}
      <ModeChip.Exit
        label={t('chip.on.aria')}
        onClick={exitChip}
      />
    </ModeChip>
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
  const handleToggle = useCallback((): void => { onOpenChange(!open) }, [onOpenChange, open])
  const handleClose = useCallback((): void => { onOpenChange(false) }, [onOpenChange])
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
      onClose={handleClose}
      anchor={(
        <ModeChip.Segment
          kind="param"
          label={label}
          icon={icon}
          expanded={open}
          onClick={handleToggle}
        >
          {value}
        </ModeChip.Segment>
      )}
    />
  )
}
