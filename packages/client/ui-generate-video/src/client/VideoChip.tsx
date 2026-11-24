/** Studio control bar for direct video generation: model, references, ratio/resolution, duration. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Button, Checkbox, IconClockOutlineRegular, IconCloseOutlineRegular, IconFollowsystemOutlineRegular,
  IconSparkleRegular, IconVideoGenerateOutlineRegular, Menu, ModeChip,
  StudioControlBar, StudioControlButton, StudioModeSwitcher,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest, VideoAspectRatio, VideoModelDescriptor, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'
import {
  HAT_STYLE_ID, VIDEO_TOOL_ID, audioReferences, isHatStyle, selectedVideoModel,
  type createVideoStore, type VideoSettings,
} from './settings.ts'
import { VideoDuration } from './VideoDuration.tsx'
import css from './VideoDock.module.css'

/** Material choices captured before asynchronous upload starts. */
export type VideoMaterialSelection = Pick<VideoSettings, 'inputMode' | 'useImages' | 'audioUrls' | 'firstFrameIndex' | 'lastFrameIndex' | 'startSeconds' | 'requireAudio'> & { maxImages: number }
/** Attachment check shared by preview and real submission. */
export type VideoMaterialCheck = { ok: false; text: string } | { ok: true; images: number; files: number }
/** Composer operations supplied by the plugin registration. */
export interface VideoChipInjected extends ComposerToolChipInjected {
  setPlaceholder: (text: string | null) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  checkMaterials: (request: ComposerSubmitRequest, materials: VideoMaterialSelection | 'hat') => VideoMaterialCheck
  send: (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'input'>, materials: VideoMaterialSelection) => Promise<SubmitOutcome>
  remake: (request: ComposerSubmitRequest, notes: string) => Promise<SubmitOutcome>
  reloadModels: () => void
  /** Whether Send calls the vendor; false records a local preview of the validated request. */
  generationEnabled: boolean
}
/** Slot-derived video entry props. */
export type VideoChipProps = PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createVideoStore>> & InjectFace<VideoChipInjected> & PropsLocale<'generateVideo'>

/**
 * Short capability list shown under each model in the model menu.
 * @param model - model capabilities from the Host catalog.
 * @param t - locale lookup.
 * @returns localized capability fragments.
 */
function capabilities(model: VideoModelDescriptor, t: VideoChipProps['t']): string[] {
  return [
    ...(model.inputModes.includes('references') ? [t('models.capImages', { n: model.maxImages })] : []),
    ...(model.inputModes.includes('frames') ? [t('models.capFrames')] : []),
    ...(model.inputModes.includes('video-reference') ? [t('models.capVideo')] : []),
    ...(model.maxAudios > 0 ? [t('models.capAudio', { n: model.maxAudios })] : []),
  ]
}

const isPortrait = (ratio: VideoAspectRatio | undefined): boolean => ratio === '9:16' || ratio === '3:4'

/** Keep model-specific controls within one Studio control bar. */
export function VideoChip({ useToolFocus, useStore, actions, setFocus, setPlaceholder, registerSubmitInterceptor,
  registerActivation, checkMaterials, send, remake, reloadModels, generationEnabled, t, useResource }: VideoChipProps) {
  const focus = useToolFocus(value => value)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const catalog = useResource<'video-models'>(active ? 'dsh-resource://video-models/catalog' : '')
  const hat = isHatStyle(settings)
  const model = selectedVideoModel(catalog.value, settings)
  const ready = catalog.status === 'live' && catalog.value?.configured === true && model !== undefined
  const current = useRef({ active, settings, model, ready, generationEnabled })
  current.current = { active, settings, model, ready, generationEnabled }
  const [open, setOpen] = useState<'model' | 'spec' | 'duration' | null>(null)
  const [pendingModel, setPendingModel] = useState<VideoModelDescriptor | null>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])
  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => {
    if (!active) return
    setPlaceholder(t(hat ? 'composer.hatPlaceholder' : 'composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, hat, setPlaceholder, t])
  useEffect(() => registerSubmitInterceptor(async (request) => {
    const { active, settings, model, ready, generationEnabled } = current.current
    if (request.composerFocus !== undefined && request.composerFocus.id !== VIDEO_TOOL_ID) return null
    if (!active) return request.composerFocus?.id === VIDEO_TOOL_ID ? { kind: 'error', text: t('submit.modeChanged') } : null
    if (!ready || model === undefined) return { kind: 'error', text: t('models.unavailable') }
    const prompt = request.text.trim()
    if (isHatStyle(settings)) {
      if (prompt.length > 2000) return { kind: 'error', text: t('submit.hatNotesLimit') }
      const checked = checkMaterials(request, 'hat')
      if (!checked.ok) return { kind: 'error', text: checked.text }
      if (generationEnabled) return remake(request, prompt)
      actions.setDemoResult({ style: HAT_STYLE_ID, model: model.displayName, materials: t('demo.hatSummary', { images: checked.images, files: checked.files }),
        aspectRatio: null, resolution: null, duration: null, prompt })
      return { kind: 'error', text: t('preview.cannotGenerate') }
    }
    if (settings.requireModelSelection) return { kind: 'error', text: t('models.choose') }
    if (!prompt) return { kind: 'error', text: t('submit.promptRequired') }
    const aspectRatio = settings.aspectRatio ?? model.defaults.aspectRatio
    const resolution = settings.resolution ?? model.defaults.resolution
    const range = model.resolutions.find(value => value.id === resolution)
    if (!model.aspectRatios.includes(aspectRatio) || range === undefined || !Number.isInteger(settings.duration)
      || settings.duration < range.minSeconds || settings.duration > range.maxSeconds) return { kind: 'error', text: t('parameters.invalid') }
    if (!model.inputModes.includes(settings.inputMode)) return { kind: 'error', text: t('materials.unsupported') }
    const audios = audioReferences(settings.audioUrls, model.maxAudios)
    if (audios === null) return { kind: 'error', text: t('materials.audioInvalid', { n: model.maxAudios }) }
    if (settings.inputMode !== 'references' && settings.audioUrls.trim()) return { kind: 'error', text: t('materials.exclusive') }
    const seed = settings.seed.trim() === '' ? undefined : Number(settings.seed)
    if (seed !== undefined && !Number.isSafeInteger(seed)) return { kind: 'error', text: t('parameters.seedInvalid') }
    if (!Number.isFinite(settings.startSeconds) || settings.startSeconds < 0) return { kind: 'error', text: t('parameters.invalid') }
    const materials = { ...settings, maxImages: model.maxImages }
    const checked = checkMaterials(request, materials)
    if (!checked.ok) return { kind: 'error', text: checked.text }
    if (generationEnabled) {
      return send(request, {
        model: model.id, prompt, aspectRatio, resolution, duration: settings.duration,
        ...(seed === undefined ? {} : { seed }), ...(model.promptSkill ? { promptSkill: settings.promptSkill } : {}),
      }, materials)
    }
    actions.setDemoResult({
      style: settings.template, model: model.displayName, aspectRatio, resolution, duration: settings.duration, prompt,
      materials: t('demo.materialSummary', { mode: t(`materials.${settings.inputMode}`), images: checked.images, files: checked.files,
        audios: settings.inputMode === 'references' ? audios.length : 0 }),
    })
    return { kind: 'error', text: t('preview.cannotGenerate') }
  }), [registerSubmitInterceptor, checkMaterials, send, remake, actions, t])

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
  const demo = settings.demoResult
  const stopEscape = (event: { key: string; stopPropagation: () => void }): void => { if (event.key !== 'Escape') event.stopPropagation() }
  return <div className={css.videoEntry}>
    {demo !== null && <section className={css.demoPanel} aria-live="polite" data-video-demo-result>
      <p className={css.demoKicker}>{t('demo.kicker')}</p>
      <p className={css.demoNotice}>{t('demo.notReal')}</p>
      <dl className={css.demoList}>
        <div><dt>{t('demo.style')}</dt><dd>{demo.style === 'standard' ? t('template.standard') : demo.style === HAT_STYLE_ID ? t('template.hat') : t(`style.${demo.style}.title`)}</dd></div>
        <div><dt>{t('demo.model')}</dt><dd>{demo.model}</dd></div>
        <div><dt>{t('demo.material')}</dt><dd>{demo.materials}</dd></div>
        {demo.aspectRatio !== null && <div><dt>{t('demo.aspect')}</dt><dd>{demo.aspectRatio}</dd></div>}
        {demo.resolution !== null && <div><dt>{t('demo.resolution')}</dt><dd>{demo.resolution.toUpperCase()}</dd></div>}
        {demo.duration !== null && <div><dt>{t('demo.duration')}</dt><dd>{t('composer.seconds', { n: demo.duration })}</dd></div>}
        <div><dt>{t('demo.prompt')}</dt><dd>{demo.prompt === '' ? t('demo.noPrompt') : demo.prompt}</dd></div>
      </dl>
    </section>}
    <StudioControlBar className={css.videoChip}>
      <StudioModeSwitcher headingLabel={t('studio.modeHeader')} triggerLabel={t('studio.modeSwitch')} activeLabel={t('chip.label')}
        activeIcon="video" selectedId={VIDEO_TOOL_ID} options={[{ id: VIDEO_TOOL_ID, label: t('studio.mode.video'), icon: 'video' }]}
        onSelect={() => { setOpen(null) }} />
      <span className={css.experimental}>{t('composer.beta')}</span>
      <Menu open={open === 'model'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null); setPendingModel(null) }}
        anchor={<StudioControlButton label={t('models.label')} icon={<IconSparkleRegular size={14} />} accentIcon spark expanded={open === 'model'}
          onClick={() => { setOpen(open === 'model' ? null : 'model'); setPendingModel(null) }}>
          {!hat && settings.requireModelSelection ? t('models.choose') : model?.displayName ?? t('models.label')}
        </StudioControlButton>}>
        <section className={css.dock} onKeyDown={stopEscape}>
          {hat && <p className={css.hint}>{t('models.hatLocked')}</p>}
          {catalog.value?.models.map(candidate => <button type="button" key={candidate.id} className={css.modelOption}
            aria-pressed={candidate.id === model?.id} disabled={hat} onClick={() => { changeModel(candidate) }}>
            <span>{candidate.displayName}</span>
            <span className={css.hint}>{candidate.resolutions.map(item => item.id.toUpperCase()).join(' / ')} · {t('models.upTo', { n: Math.max(...candidate.resolutions.map(item => item.maxSeconds)) })}</span>
            <span className={css.hint}>{capabilities(candidate, t).join(' · ')}</span>
          </button>)}
          {pendingModel !== null && targetRange !== undefined && <div className={css.confirm}>
            <p>{t('models.adjust', { model: pendingModel.displayName, ratio: nextRatio, resolution: targetRange.id, duration: Math.max(targetRange.minSeconds, Math.min(settings.duration, targetRange.maxSeconds)) })}</p>
            <Button size="sm" onClick={() => { actions.setModel(pendingModel); setPendingModel(null); setOpen(null) }}>{t('models.apply')}</Button>
          </div>}
        </section>
      </Menu>
      {!hat && model !== undefined && <>
        <Menu open={open === 'spec'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null) }}
          anchor={<StudioControlButton label={t('studio.spec')} spark expanded={open === 'spec'}
            icon={<IconFollowsystemOutlineRegular size={14} className={isPortrait(ratio) ? css.portrait : undefined} />}
            onClick={() => { setOpen(open === 'spec' ? null : 'spec') }}>
            {`${ratio ?? '—'} · ${resolution?.toUpperCase() ?? '—'}`}
          </StudioControlButton>}>
          <section className={css.dock} onKeyDown={stopEscape}>
            <p className={css.sectionHeading}>{t('composer.orientation')}</p>
            <div className={css.choiceGrid}>
              {model.aspectRatios.map(value => <button type="button" key={value} className={css.durationChoice} aria-pressed={value === ratio}
                onClick={() => { actions.setAspectRatio(value) }}>{value}</button>)}
            </div>
            <p className={css.sectionHeading}>{t('composer.resolution')}</p>
            <div className={css.choiceGrid}>
              {model.resolutions.map(value => <button type="button" key={value.id} className={css.durationChoice} aria-pressed={value.id === resolution}
                onClick={() => { actions.setResolution(value.id as VideoResolution) }}>{value.id.toUpperCase()}</button>)}
            </div>
            <details><summary>{t('parameters.advanced')}</summary>
              <label className={css.field}><span>{t('parameters.seed')}</span><input value={settings.seed} inputMode="numeric" onChange={(event) => { actions.setSeed(event.target.value) }} /></label>
              {model.promptSkill && <Checkbox checked={settings.promptSkill} onChange={actions.setPromptSkill} label={t('parameters.optimize')} />}
            </details>
          </section>
        </Menu>
        <Menu open={open === 'duration'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null) }}
          anchor={<StudioControlButton label={t('composer.duration')} icon={<IconClockOutlineRegular size={14} />} expanded={open === 'duration'}
            onClick={() => { setOpen(open === 'duration' ? null : 'duration') }}>{t('composer.seconds', { n: settings.duration })}</StudioControlButton>}>
          <div className={css.dock} onKeyDown={stopEscape}><VideoDuration useStore={useStore} actions={actions} t={t} model={model} /></div>
        </Menu>
      </>}
      <StudioControlButton label={t('composer.close')} icon={<IconCloseOutlineRegular size={14} />} tone="secondary"
        onClick={() => { setOpen(null); setFocus(null) }}>{t('studio.exit')}</StudioControlButton>
    </StudioControlBar>
    {!ready && catalog.status !== 'loading' && <div className={css.catalogError} role="alert"><span>{t('models.unavailable')}</span>
      <Button variant="outline" size="sm" onClick={reloadModels}>{t('models.retry')}</Button></div>}
  </div>
}
