/** Compact model, output and material controls for direct video generation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Checkbox, IconVideoGenerateOutlineRegular, Menu, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerAttachmentPresentation, ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest, VideoAspectRatio, VideoModelDescriptor, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'
import { VIDEO_TOOL_ID, VIDEO_TEMPLATE_IDS, audioReferences, type createVideoStore, type VideoSettings } from './settings.ts'
import { GENERATE_VIDEO_REFERENCE_SOURCE } from './video-reference-source.ts'
import { VideoDock } from './VideoDock.tsx'
import { VideoDuration } from './VideoDuration.tsx'
import { VideoTemplates } from './VideoTemplates.tsx'
import css from './VideoDock.module.css'

/** Material choices captured before asynchronous upload starts. */
export type VideoMaterialSelection = Pick<VideoSettings, 'inputMode' | 'useImages' | 'audioUrls' | 'firstFrameIndex' | 'lastFrameIndex' | 'startSeconds' | 'requireAudio'> & { maxImages: number }
/** Composer operations supplied by the plugin registration. */
export interface VideoChipInjected extends ComposerToolChipInjected {
  setPlaceholder: (text: string | null) => void
  setPresentation: (presentation: ComposerAttachmentPresentation) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  send: (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'input'>, materials: VideoMaterialSelection) => Promise<SubmitOutcome>
  remake: (request: ComposerSubmitRequest, notes: string) => Promise<SubmitOutcome>
  reloadModels: () => void
}
/** Slot-derived video entry props. */
export type VideoChipProps = PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createVideoStore>> & InjectFace<VideoChipInjected> & PropsLocale<'generateVideo'>

/** Keep model-specific controls within one composer entry. */
export function VideoChip({ useToolFocus, useStore, actions, setFocus, setPlaceholder, setPresentation, registerSubmitInterceptor,
  registerActivation, send, remake, reloadModels, t, useInput, inputActions, pickAttachments, useResource }: VideoChipProps) {
  const focus = useToolFocus(value => value)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const input = useInput(value => value)
  const catalog = useResource<'video-models'>(active ? 'dsh-resource://video-models/catalog' : '')
  const hat = settings.workflow === 'hat-reference-v1'
  const model = catalog.value?.models.find(value => value.id === (hat ? 'minimax-h3' : settings.model ?? catalog.value?.defaultModel))
  const ready = catalog.status === 'live' && catalog.value?.configured === true && model !== undefined
  const current = useRef({ active, settings, model, ready })
  current.current = { active, settings, model, ready }
  const [open, setOpen] = useState<'model' | 'materials' | 'format' | 'duration' | null>(null)
  const [pendingModel, setPendingModel] = useState<VideoModelDescriptor | null>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])
  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => {
    if (!active) return
    setPlaceholder(t(hat ? 'composer.hatPlaceholder' : 'composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, hat, setPlaceholder, t])
  // Publish only while this mode is active. The cleanup restores the rail
  // before another mode's effect publishes its own presentation.
  useEffect(() => {
    if (!active) return
    setPresentation({ kind: 'leading' })
    return () => { setPresentation({ kind: 'rail' }) }
  }, [active, setPresentation])
  useEffect(() => {
    if (!active || settings.workflow !== 'standard' || settings.inputMode !== 'references') return
    if (model?.inputModes.includes('video-reference') !== true) return
    const cited = input.occurrences.filter(item => item.source === GENERATE_VIDEO_REFERENCE_SOURCE)
    if (cited.length === 1) actions.setInputMode('video-reference')
  }, [active, actions, input.occurrences, model, settings.inputMode, settings.workflow])
  useEffect(() => registerSubmitInterceptor(async (request) => {
    const { active, settings, model, ready } = current.current
    if (request.composerFocus !== undefined && request.composerFocus.id !== VIDEO_TOOL_ID) return null
    if (!active) return request.composerFocus?.id === VIDEO_TOOL_ID ? { kind: 'error', text: t('submit.modeChanged') } : null
    if (!ready || model === undefined) return { kind: 'error', text: t('models.unavailable') }
    if (settings.workflow === 'hat-reference-v1') return remake(request, request.text.trim())
    if (settings.requireModelSelection) return { kind: 'error', text: t('models.choose') }
    if (!request.text.trim()) return { kind: 'error', text: t('submit.promptRequired') }
    const aspectRatio = settings.aspectRatio ?? model.defaults.aspectRatio
    const resolution = settings.resolution ?? model.defaults.resolution
    const range = model.resolutions.find(value => value.id === resolution)
    if (!model.aspectRatios.includes(aspectRatio) || range === undefined || !Number.isInteger(settings.duration)
      || settings.duration < range.minSeconds || settings.duration > range.maxSeconds) return { kind: 'error', text: t('parameters.invalid') }
    const mentions = request.references.filter(item => item.source === GENERATE_VIDEO_REFERENCE_SOURCE)
    if (mentions.length > 1) return { kind: 'error', text: t('mention.one') }
    if (mentions.length === 1 && settings.inputMode === 'frames') return { kind: 'error', text: t('mention.frames') }
    const inputMode = mentions.length === 1 ? 'video-reference' : settings.inputMode
    if (!model.inputModes.includes(inputMode)) return { kind: 'error', text: t('materials.unsupported') }
    if (audioReferences(settings.audioUrls, model.maxAudios) === null) return { kind: 'error', text: t('materials.audioInvalid', { n: model.maxAudios }) }
    if (inputMode !== 'references' && settings.audioUrls.trim()) return { kind: 'error', text: t('materials.exclusive') }
    const seed = settings.seed.trim() === '' ? undefined : Number(settings.seed)
    if (seed !== undefined && !Number.isSafeInteger(seed)) return { kind: 'error', text: t('parameters.seedInvalid') }
    if (!Number.isFinite(settings.startSeconds) || settings.startSeconds < 0) return { kind: 'error', text: t('parameters.invalid') }
    return send(request, {
      model: model.id, prompt: request.text.trim(), aspectRatio, resolution, duration: settings.duration,
      ...(seed === undefined ? {} : { seed }), ...(model.promptSkill ? { promptSkill: settings.promptSkill } : {}),
    }, { ...settings, inputMode, maxImages: model.maxImages })
  }), [registerSubmitInterceptor, send, remake, t])

  if (focus !== null && !active) return null
  if (!active) return <ModeChip><ModeChip.Segment kind="identity" label={t('composer.open')}
    icon={<IconVideoGenerateOutlineRegular size={14} />} tag={t('composer.beta')} onClick={activate}>{t('chip.label')}</ModeChip.Segment></ModeChip>
  const ratio = settings.aspectRatio ?? model?.defaults.aspectRatio
  const resolution = settings.resolution ?? model?.defaults.resolution
  const changeModel = (candidate: VideoModelDescriptor): void => {
    const range = candidate.resolutions.find(value => value.id === resolution)
    if (ratio !== undefined && (!candidate.aspectRatios.includes(ratio) || range === undefined
      || settings.duration < range.minSeconds || settings.duration > range.maxSeconds)) setPendingModel(candidate)
    else { actions.setModel(candidate); setOpen(null) }
  }
  const targetRange = pendingModel?.resolutions.find(value => value.id === resolution)
    ?? pendingModel?.resolutions.find(value => value.id === pendingModel.defaults.resolution)
  const nextRatio = pendingModel === null ? '' : ratio !== undefined && pendingModel.aspectRatios.includes(ratio) ? ratio : pendingModel.defaults.aspectRatio
  const toggle = (next: 'model' | 'materials' | 'format' | 'duration'): void => {
    setPendingModel(null)
    setOpen(open === next ? null : next)
  }
  const keepMenuKeys = (event: { key: string; stopPropagation: () => void }): void => {
    if (event.key !== 'Escape') event.stopPropagation()
  }
  return <div className={css.entry}>
    <div className={css.chips}>
      <ModeChip focused>
        <ModeChip.Segment kind="identity" label={t('title')} icon={<IconVideoGenerateOutlineRegular size={14} />}>{t('chip.label')}</ModeChip.Segment>
        <ModeChip.Exit label={t('composer.close')} onClick={() => { setOpen(null); setFocus(null) }} />
      </ModeChip>
      <ModeChip>
        <Menu open={open === 'model'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null); setPendingModel(null) }}
          anchor={<ModeChip.Segment kind="param" label={t('models.label')} expanded={open === 'model'} onClick={() => { toggle('model') }}>
            {!hat && settings.requireModelSelection ? t('models.choose') : model?.displayName ?? t('models.label')}
          </ModeChip.Segment>}>
          <section className={css.dock}>
            {catalog.value?.models.map(candidate => <button type="button" key={candidate.id} className={css.modelOption}
              aria-pressed={candidate.id === model?.id} disabled={hat} onClick={() => { changeModel(candidate) }}>
              <span>{candidate.displayName}</span><span className={css.hint}>{candidate.resolutions.map(item => item.id).join(' / ')} · {t('models.upTo', { n: Math.max(...candidate.resolutions.map(item => item.maxSeconds)) })}</span>
            </button>)}
            {pendingModel !== null && targetRange !== undefined && <div className={css.confirm}>
              <p>{t('models.adjust', { model: pendingModel.displayName, ratio: nextRatio, resolution: targetRange.id, duration: Math.max(targetRange.minSeconds, Math.min(settings.duration, targetRange.maxSeconds)) })}</p>
              <Button size="sm" onClick={() => { actions.setModel(pendingModel); setPendingModel(null); setOpen(null) }}>{t('models.apply')}</Button>
            </div>}
          </section>
        </Menu>
      </ModeChip>
      <ModeChip>
        <Menu open={open === 'materials'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null) }}
          anchor={<ModeChip.Segment kind="param" label={t('materials.mode')} expanded={open === 'materials'} onClick={() => { toggle('materials') }}>
            {t(`materials.${settings.inputMode}`)}
          </ModeChip.Segment>}>
          {model !== undefined && <div onKeyDown={keepMenuKeys}><VideoDock useStore={useStore} actions={actions} t={t} model={model} attachmentCount={input.attachmentIds.length}
            pickAttachments={() => { setOpen(null); pickAttachments(() => { actions.setUseImages(true) }) }} /></div>}
        </Menu>
      </ModeChip>
      <ModeChip>
        <Menu open={open === 'format'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null) }}
          anchor={<ModeChip.Segment kind="param" label={t('composer.format')} expanded={open === 'format'} onClick={() => { toggle('format') }}>
            {hat ? t('template.hatShort') : `${ratio ?? '—'} · ${resolution ?? '—'}`}
          </ModeChip.Segment>}>
          <section className={css.dock} onKeyDown={keepMenuKeys}>
            <label className={css.field}><span>{t('parameters.workflow')}</span><select value={settings.workflow}
              onChange={(event) => { actions.setWorkflow(event.target.value as VideoSettings['workflow']) }}>
              {VIDEO_TEMPLATE_IDS.map(id => <option value={id} key={id}>{t(id === 'standard' ? 'template.standard' : 'template.hat')}</option>)}
            </select></label>
            {hat ? <p>{t('template.hat.output')}</p> : model !== undefined && <>
              <label className={css.field}><span>{t('composer.orientation')}</span><select value={ratio} onChange={(event) => { actions.setAspectRatio(event.target.value as VideoAspectRatio) }}>
                {model.aspectRatios.map(value => <option key={value} value={value}>{value}</option>)}
              </select></label>
              <label className={css.field}><span>{t('composer.resolution')}</span><select value={resolution} onChange={(event) => { actions.setResolution(event.target.value as VideoResolution) }}>
                {model.resolutions.map(value => <option key={value.id} value={value.id}>{value.id}</option>)}
              </select></label>
              <details><summary>{t('composer.templates')}</summary><VideoTemplates useStore={useStore} actions={actions} t={t} hasDraft={input.draft.trim() !== ''}
                setDraft={(text) => { inputActions.setDraft(text) }} close={() => { setOpen(null) }} /></details>
              <details><summary>{t('parameters.advanced')}</summary>
                <label className={css.field}><span>{t('parameters.seed')}</span><input value={settings.seed} inputMode="numeric" onChange={(event) => { actions.setSeed(event.target.value) }} /></label>
                {model.promptSkill && <Checkbox checked={settings.promptSkill} onChange={actions.setPromptSkill} label={t('parameters.optimize')} />}
              </details>
            </>}
          </section>
        </Menu>
      </ModeChip>
      <ModeChip>
        <Menu open={open === 'duration'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null) }}
          anchor={<ModeChip.Segment kind="param" label={t('composer.duration')} expanded={open === 'duration'} onClick={() => { toggle('duration') }}>
            {t('composer.seconds', { n: hat ? 10 : settings.duration })}
          </ModeChip.Segment>}>
          <div onKeyDown={keepMenuKeys}>
            {hat || model === undefined
              ? <section className={css.dock}><p>{t(hat ? 'template.hat.output' : 'models.unavailable')}</p></section>
              : <VideoDuration useStore={useStore} actions={actions} t={t} model={model} />}
          </div>
        </Menu>
      </ModeChip>
    </div>
    {!ready && catalog.status !== 'loading' && <div className={css.catalogError} role="alert"><span>{t('models.unavailable')}</span>
      <Button variant="outline" size="sm" onClick={reloadModels}>{t('models.retry')}</Button></div>}
  </div>
}
