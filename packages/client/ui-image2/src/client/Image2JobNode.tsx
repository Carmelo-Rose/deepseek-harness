import { useCallback, useEffect, useRef, useState } from 'react'
import { IconEditOutlineRegular, IconRefreshOutlineRegular, IconSparkleRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { IMAGE2_MINISO_LOGO_OPERATION } from '@deepseek-ai/dsh-image2-mode/types'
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
   * Re-roll this whole job on its recorded parameters. The results arrive as
   * their own job card; this one keeps its images.
   */
  regenerate: (jobId: Image2JobId) => Promise<void>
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
 * Conversation Node for one Image2 job: prompt-titled batch header, the
 * whole-batch re-roll and save-as-template actions once it settles, edit again
 * once it has settled at least once, and the live slot gallery — every
 * requested slot holds its place from the first frame, so the run is watched
 * here instead of appearing only at the end.
 *
 * There is no stop control. A soft stop only blocks slots that have not
 * started, and Image2 opens every slot of a run at once, so the vendor
 * finishes the work either way and the button only claimed otherwise.
 */
export function Image2JobNode({
  node, loadImage, retrySlot, regenerate, reedit, useAsReference, saveTemplate, split, splitLayers,
  recordUiAction = () => undefined, t,
}: Image2JobNodeProps) {
  const { jobId, prompt, aspectRatio, variants, snapshot, status, model, settledOnce } = node.data
  const logoJob = snapshot.model === IMAGE2_MINISO_LOGO_OPERATION
  const displayPrompt = logoJob && (prompt === '添加 MINISO Logo' || prompt === '添加Logo')
    ? t('template.tpl-miniso-logo.title') : prompt
  const jobModel = model ?? IMAGE2_DEFAULT_MODEL
  const cardRef = useRef<HTMLDivElement | null>(null)
  const revealed = useRef(false)
  const [rerolling, setRerolling] = useState(false)
  const [editing, setEditing] = useState(false)
  const [confirmReedit, setConfirmReedit] = useState(false)
  const [saving, setSaving] = useState(false)
  // The last in-place action refusal (a deleted history row, an expired
  // Session); without it a retry or re-roll that the Host refused does nothing.
  const [actionError, setActionError] = useState<string | null>(null)
  const runAction = (action: Promise<void>): Promise<void> => {
    setActionError(null)
    return action.catch((error: unknown) => {
      setActionError(error instanceof Error ? error.message : String(error))
    })
  }
  const retry = (index: number, selection?: Image2ModelSelection): Promise<void> =>
    runAction(selection === undefined ? retrySlot(jobId, index) : retrySlot(jobId, index, selection))
  const gallery = galleryFromSnapshot(snapshot, aspectRatio)
  const reading = status === 'running' ? 'running'
    : snapshot.stopped ? 'stopped'
      : gallery === null ? 'ok'
        : gallery.images.length === 0 ? 'failed'
          : gallery.failedSlots.length > 0 ? 'partial'
            : 'ok'
  const summary = status === 'running'
    ? t('row.progress', { done: snapshot.succeeded, total: variants })
    : reading === 'stopped' ? t('row.stopped')
      : reading === 'failed' ? t('row.failed')
        : reading === 'partial' ? t('row.partial')
          : logoJob ? t('logoTemplate.done', { count: snapshot.succeeded })
            : t('row.summary', {
              succeeded: snapshot.succeeded,
              variants,
              ratio: aspectRatio,
            })
  // Whole-batch header actions stay on the current settled status. Per-slot
  // re-runs stay available after the first settle so siblings remain actionable
  // while one slot is regenerating in place (status flips back to running).
  const settled = status === 'completed'
  const slotActionsReady = settledOnce && !logoJob
  // Edit again stays after the first settle, including a failed run and an
  // in-place retry that flips status back to running. Re-roll stays on the
  // current settled status.
  const showReedit = settledOnce && !logoJob
  const firstImage = snapshot.slots.find(slot => slot.image !== undefined)?.image
  const savedRatio = image2AspectRatioOf(aspectRatio)
  const templateDraft = {
    prompt,
    model: jobModel,
    ...savedRatio === undefined ? {} : { aspectRatio: savedRatio },
    ...firstImage === undefined ? {} : { thumbnail: firstImage },
  }
  // A re-roll starts its own job card; this one is done being waited on, so the
  // pending flag only covers the moment between the click and that card
  // appearing.
  const reroll = (): void => {
    recordUiAction('image2', 'regenerate', jobId)
    setRerolling(true)
    void runAction(regenerate(jobId)).finally(() => { setRerolling(false) })
  }
  // Edit again only fills the composer. An occupied composer asks first.
  // A deleted row and a list failure are reported above the composer.
  const editAgain = (replace: boolean): void => {
    if (!replace) recordUiAction('image2', 'edit', jobId)
    setEditing(true)
    setConfirmReedit(false)
    const pending = replace ? reedit(jobId, { replace: true }) : reedit(jobId)
    void runAction(pending.then((result) => {
      if (result.kind === 'needs-confirm') setConfirmReedit(true)
    })).finally(() => { setEditing(false) })
  }
  // Stable continue-create callback so the gallery selection host does not
  // re-register on every render beside a tool-card gallery.
  const continueAsReference = useCallback((images: readonly ImageAttachmentRef[]) => {
    void useAsReference(images)
  }, [useAsReference])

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
        icon={reading === 'failed'
          ? <StateDot state="error" />
          : reading === 'stopped'
            ? <StateDot state="warning" />
            : <IconSparkleRegular size={14} />}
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
              {settled && (
                <button
                  type="button"
                  className={jobCss.action}
                  disabled={rerolling}
                  data-image2-regenerate="job"
                  onClick={reroll}
                >
                  <IconRefreshOutlineRegular />
                  {t('job.regenerate')}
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
          onRetry={slotActionsReady
            ? (index: number) => { void retry(index) }
            : undefined}
          onRegenerate={slotActionsReady
            ? (index: number) => { void retry(index) }
            : undefined}
          onUseAsReference={continueAsReference}
          split={split}
          splitLayers={splitLayers}
          selectionScope={jobId}
          {...logoJob ? {} : { jobModel }}
          onDowngrade={slotActionsReady
            ? (indices: readonly number[], selection: Image2ModelSelection) => {
              recordUiAction('image2', 'retry', jobId)
              void Promise.all(indices.map(async index => retry(index, selection)))
            }
            : undefined}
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
        onReplace={() => { editAgain(true) }}
        onCancel={() => { setConfirmReedit(false) }}
        t={t}
      />
      <SaveTemplateDialog
        open={saving}
        draft={templateDraft}
        loadImage={loadImage}
        onSave={async (title: string) => {
          recordUiAction('image2', 'save-template', jobId)
          await saveTemplate({ ...templateDraft, title })
        }}
        onClose={() => { setSaving(false) }}
        t={t}
      />
    </div>
  )
}
