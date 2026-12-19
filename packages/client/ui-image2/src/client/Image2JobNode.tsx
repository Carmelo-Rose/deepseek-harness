import { useCallback, useEffect, useRef, useState } from 'react'
import { IconEditOutlineRegular, IconSparkleRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { isImage2LogoOperation } from '@deepseek-ai/dsh-image2-mode/types'
import type { Image2JobId, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'
import type { UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { BatchPromptHeader } from './BatchPromptHeader.tsx'
import { image2AspectRatioOf, IMAGE2_DEFAULT_MODEL } from './constants.ts'
import type {} from './image2-job-definition.ts'
import { Image2SlotGallery } from './ImageGallery.tsx'
import { ReferenceModelResults } from './ReferenceModelResults.tsx'
import type { Image2SplitVerbs } from './Image2SplitFlow.tsx'
import type { SplitImage2Layers } from './Image2Layers.tsx'
import { galleryFromSnapshot } from './meta.ts'
import { Image2ReeditConfirm } from './Image2ReeditConfirm.tsx'
import type { Image2ReeditResult } from './reedit.ts'
import { SaveTemplateDialog, type Image2SaveTemplateDraft } from './SaveTemplateDialog.tsx'
import type { GenerateImageFace } from './slots.ts'
import css from './GenerateImageRow.module.css'
import jobCss from './Image2JobNode.module.css'

/** Injected verbs for one Image2 job node. */
export interface Image2JobInjected extends GenerateImageFace {
  /**
   * Re-run one settled slot of this job, in place. An optional `model`
   * overrides the job's own model + quality for this one slot (a downgrade
   * retry); omit to replay the job's own model, unchanged.
   */
  retrySlot: (jobId: Image2JobId, index: number, model?: Image2ModelSelection) => Promise<void>
  /**
   * Fill the composer from this job's history row and focus Image2.
   * Does not send. A second call with `replace` overwrites an occupied composer.
   */
  reedit: (jobId: Image2JobId, options?: { readonly replace?: boolean }) => Promise<Image2ReeditResult>
  /** Attach one or more results to the composer as references and re-enter the mode. */
  useAsReference: (images: readonly ImageAttachmentRef[]) => Promise<void>
  /** Keep this run's prompt as an inspiration template. */
  saveTemplate: (input: Image2SaveTemplateDraft & { title: string }) => Promise<void>
  /** Propose and commit the panels of one result. */
  split: Image2SplitVerbs
  /** Decompose a committed result into aligned raster layers. */
  splitLayers?: SplitImage2Layers | undefined
  /** Local click log. Absent when the writer is not mounted. */
  recordUiAction?: UiActionRecorder
}

/** Full Image2 job node props. */
export type Image2JobNodeProps =
  PropsRuntime<'conversation.chat.node', 'image2-job'>
  & InjectFace<Image2JobInjected>
  & PropsLocale<'image2'>

/**
 * Conversation Node for one Image2 job. The gallery reserves each slot from
 * the first frame. The header exposes template saving and re-edit after the
 * job settles.
 *
 * There is no stop control. A soft stop only blocks slots that have not
 * started, and Image2 opens every slot of a run at once, so the vendor
 * finishes the work either way and the button only claimed otherwise.
 */
export function Image2JobNode({
  node, loadImage, retrySlot, reedit, useAsReference, saveTemplate, split, splitLayers,
  recordUiAction = () => undefined, t,
}: Image2JobNodeProps) {
  const { jobId, prompt, aspectRatio, variants, snapshot, status, model, settledOnce } = node.data
  const logoOperation = isImage2LogoOperation(snapshot.model) ? snapshot.model : undefined
  const logoJob = logoOperation !== undefined
  const displayPrompt = logoOperation === undefined ? prompt : t(`logoTemplate.operation.${logoOperation}`)
  const jobModel: Image2ModelSelection = model ?? (snapshot.model === 'gpt-image-2.5'
    ? { model: 'gpt-image-2.5', quality: 'standard' }
    : IMAGE2_DEFAULT_MODEL)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const revealed = useRef(false)
  const [editing, setEditing] = useState(false)
  const [confirmReedit, setConfirmReedit] = useState(false)
  const [saving, setSaving] = useState(false)
  // Surface action refusals such as a deleted history row or expired Session.
  const [actionError, setActionError] = useState<string | null>(null)
  const runAction = useCallback((action: Promise<void>): Promise<void> => {
    setActionError(null)
    return action.catch((error: unknown) => {
      setActionError(error instanceof Error ? error.message : String(error))
    })
  }, [])
  const retry = useCallback((index: number, selection?: Image2ModelSelection): Promise<void> =>
    runAction(selection === undefined ? retrySlot(jobId, index) : retrySlot(jobId, index, selection)),
  [jobId, retrySlot, runAction])
  const gallery = galleryFromSnapshot(snapshot, aspectRatio)
  const unconfirmed = snapshot.slots.some(slot => slot.errorCode === 'submission-outcome-unknown'
    || slot.error?.includes('接单结果未知') === true)
  let reading: 'running' | 'stopped' | 'ok' | 'failed' | 'partial'
  if (status === 'running') reading = 'running'
  else if (snapshot.stopped) reading = 'stopped'
  else if (gallery === null) reading = 'ok'
  else if (gallery.images.length === 0) reading = 'failed'
  else if (gallery.failedSlots.length > 0) reading = 'partial'
  else reading = 'ok'
  let summary: string
  if (status === 'running') {
    summary = t('row.progress', { done: snapshot.succeeded + (logoJob ? snapshot.failed : 0), total: variants })
  } else if (reading === 'stopped') summary = t('row.stopped')
  else if (reading === 'failed') summary = t(unconfirmed ? 'row.unconfirmed' : 'row.failed')
  else if (reading === 'partial') summary = t(unconfirmed ? 'row.partialUnconfirmed' : 'row.partial')
  else if (logoJob) summary = t('logoTemplate.done', { count: snapshot.succeeded })
  else {
    summary = t('row.summary', {
      succeeded: snapshot.succeeded,
      variants,
      ratio: aspectRatio,
    })
  }
  // Template saving requires a settled snapshot. Re-edit and sibling slot
  // actions remain available during an in-place re-run.
  const settled = status === 'completed'
  const slotActionsReady = settledOnce && !logoJob
  const showReedit = settledOnce && !logoJob
  const firstImage = snapshot.slots.find(slot => slot.image !== undefined)?.image
  const savedRatio = image2AspectRatioOf(aspectRatio)
  const templateDraft = {
    prompt,
    model: jobModel,
    ...savedRatio === undefined ? {} : { aspectRatio: savedRatio },
    ...firstImage === undefined ? {} : { thumbnail: firstImage },
  }
  // Edit again only fills the composer. An occupied composer asks first.
  // A deleted row and a list failure are reported above the composer.
  const editAgain = useCallback((replace: boolean): void => {
    if (!replace) recordUiAction('image2', 'edit', jobId)
    setEditing(true)
    setConfirmReedit(false)
    const pending = replace ? reedit(jobId, { replace: true }) : reedit(jobId)
    void runAction(pending.then((result) => {
      if (result.kind === 'needs-confirm') setConfirmReedit(true)
    })).finally(() => { setEditing(false) })
  }, [jobId, recordUiAction, reedit, runAction])
  // Stable continue-create callback so the gallery selection host does not
  // re-register on every render beside a tool-card gallery.
  const continueAsReference = useCallback((images: readonly ImageAttachmentRef[]) => {
    void useAsReference(images)
  }, [useAsReference])
  const onRetrySlot = useCallback((index: number): void => { void retry(index) }, [retry])
  const onDowngrade = useCallback((indices: readonly number[], selection: Image2ModelSelection): void => {
    recordUiAction('image2', 'retry', jobId)
    void Promise.all(indices.map(async index => retry(index, selection)))
  }, [jobId, recordUiAction, retry])
  const onReplace = useCallback((): void => { editAgain(true) }, [editAgain])
  const onCancel = useCallback((): void => { setConfirmReedit(false) }, [])
  const onSaveTemplate = useCallback(async (title: string): Promise<void> => {
    recordUiAction('image2', 'save-template', jobId)
    await saveTemplate({ ...templateDraft, title })
  }, [jobId, recordUiAction, saveTemplate, templateDraft])
  const onCloseTemplate = useCallback((): void => { setSaving(false) }, [])
  let icon
  if (reading === 'failed') icon = <StateDot state="error" />
  else if (reading === 'stopped') icon = <StateDot state="warning" />
  else icon = <IconSparkleRegular size={14} />

  // A run the reader just started must be watchable. The Chat scrollport reads
  // an unrecorded scroll as reader input, so landing at the floor hands follow
  // ownership back — which is exactly what someone who just pressed Send wants.
  useEffect(() => {
    if (revealed.current || status !== 'running') return
    revealed.current = true
    cardRef.current?.scrollIntoView({ block: 'nearest' })
  }, [status])

  return (
    <div
      ref={cardRef}
      className={`${css.card} ${jobCss.job}`}
      // Keep the card compact for a lone primary tile; once reference models
      // join, unlock the full 960px width so their 4-column row can match the
      // main gallery instead of sitting in a 560px strip with empty space.
      data-single={(variants === 1 && !snapshot.referenceModels?.length) || undefined}
      data-image2-job={jobId}
      data-state={reading}
    >
      <BatchPromptHeader
        prompt={displayPrompt}
        fallbackTitle={t('job.title')}
        status={summary}
        icon={icon}
        trailing={!logoJob && (settled || showReedit)
          ? (
            <span className={jobCss.actions}>
              {settled && firstImage !== undefined && (
                <button
                  type="button"
                  className={jobCss.action}
                  data-image2-save-template
                  onClick={() => { setSaving(true) }}
                >
                  {t('template.save.action')}
                </button>
              )}
              {showReedit && (
                <button
                  type="button"
                  className={jobCss.action}
                  disabled={editing}
                  data-image2-reedit
                  onClick={() => { editAgain(false) }}
                >
                  <IconEditOutlineRegular />
                  {t('job.reedit')}
                </button>
              )}
            </span>
          )
          : undefined}
        t={t}
      />
      {snapshot.slots.length > 0 && (
        <Image2SlotGallery
          slots={snapshot.slots}
          aspectRatio={aspectRatio}
          preserveImageRatio={logoJob}
          loadImage={loadImage}
          // First settle unlocks slot actions; they stay through an in-place
          // retry so a sibling failure remains actionable while one slot runs.
          onRetry={slotActionsReady ? onRetrySlot : undefined}
          onRegenerate={slotActionsReady ? onRetrySlot : undefined}
          onUseAsReference={continueAsReference}
          split={split}
          splitLayers={splitLayers}
          selectionScope={jobId}
          {...logoJob ? {} : { jobModel }}
          onDowngrade={slotActionsReady ? onDowngrade : undefined}
          recordUiAction={recordUiAction}
          t={t}
        />
      )}
      {actionError !== null && <p className={jobCss.error} role="alert">{actionError}</p>}
      {snapshot.referenceModels !== undefined && snapshot.referenceModels.length > 0 && (
        <ReferenceModelResults
          models={snapshot.referenceModels}
          loadImage={loadImage}
          onUseAsReference={continueAsReference}
          t={t}
        />
      )}
      <Image2ReeditConfirm
        open={confirmReedit}
        onReplace={onReplace}
        onCancel={onCancel}
        t={t}
      />
      <SaveTemplateDialog
        open={saving}
        draft={templateDraft}
        loadImage={loadImage}
        onSave={onSaveTemplate}
        onClose={onCloseTemplate}
        t={t}
      />
    </div>
  )
}
