/** Compact model, output and material controls for direct video generation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconSlidersTwoOutlineRegular, IconSparkleRegular, IconVideoGenerateOutlineRegular, Menu, ModeChip, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComposerAttachmentPresentation, ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DirectVideoRequest, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'
import { VIDEO_TOOL_ID, audioReferences, type createVideoStore, type VideoSettings } from './settings.ts'
import { GENERATE_VIDEO_REFERENCE_SOURCE } from './video-reference-source.ts'
import { VideoDuration } from './VideoDuration.tsx'
import css from './VideoDock.module.css'

/** Material choices captured before asynchronous upload starts. */
export type VideoMaterialSelection = Pick<VideoSettings, 'inputMode' | 'useImages' | 'audioUrls' | 'firstFrameIndex' | 'lastFrameIndex' | 'startSeconds' | 'requireAudio'> & {
  maxImages: number
  /** The selected model can take one attached MP4 as its reference video. */
  acceptsReferenceVideo: boolean
}
/** Composer operations supplied by the plugin registration. */
export interface VideoChipInjected extends ComposerToolChipInjected {
  setPlaceholder: (text: string | null) => void
  setPresentation: (presentation: ComposerAttachmentPresentation) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  send: (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'input'>, materials: VideoMaterialSelection) => Promise<SubmitOutcome>
  reloadModels: () => void
}
/** Slot-derived video entry props. */
export type VideoChipProps = PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createVideoStore>> & InjectFace<VideoChipInjected> & PropsLocale<'generateVideo'>
  & PropsRenderSlots<'conversation.video-generation.identity'>

function isCitedVideo(item: { readonly source: string }): boolean {
  return item.source === GENERATE_VIDEO_REFERENCE_SOURCE
}

/** Keep model-specific controls within one composer entry.
 * @param props - Session draft controls and provider catalog supplied by the composer.
 * @returns An idle or focused chip, or null while another mode is active.
 */
export function VideoChip({ useToolFocus, useStore, actions, setFocus, setPlaceholder, setPresentation, registerSubmitInterceptor,
  registerActivation, send, reloadModels, t, useInput, useResource,
  renderSlotChain }: VideoChipProps) {
  const focus = useToolFocus(value => value)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const input = useInput(value => value)
  const citedVideoCount = input.occurrences.filter(isCitedVideo).length
  const catalog = useResource<'video-models'>(active ? 'dsh-resource://video-models/catalog' : '')
  const models = catalog.value?.models ?? []
  const model = models.find(value => value.id === (settings.model ?? catalog.value?.defaultModel))
  const ready = catalog.status === 'live' && catalog.value?.configured === true && model !== undefined
  const current = useRef({ active, settings, model, ready })
  current.current = { active, settings, model, ready }
  const autoVideoReference = useRef(false)
  const [open, setOpen] = useState<'mode' | 'model' | 'parameters' | null>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])
  const toggleMode = useCallback(() => { setOpen(value => value === 'mode' ? null : 'mode') }, [])
  const closeMenu = useCallback(() => { setOpen(null) }, [])
  const toggleModelMenu = useCallback(() => { setOpen(value => value === 'model' ? null : 'model') }, [])
  const toggleParametersMenu = useCallback(() => { setOpen(value => value === 'parameters' ? null : 'parameters') }, [])
  const selectModel = useCallback((id: string): void => {
    const candidate = models.find(value => value.id === id)
    if (candidate === undefined) return
    actions.setModel(candidate)
    setOpen(null)
  }, [actions, models])
  const changeResolution = useCallback((next: VideoResolution): void => {
    actions.setResolution(next)
  }, [actions])
  const exit = useCallback((): void => {
    setOpen(null)
    setFocus(null)
  }, [setFocus])
  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => {
    if (!active) return
    setPlaceholder(t('composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, setPlaceholder, t])
  // Publish only while this mode is active. The cleanup restores the rail
  // before another mode's effect publishes its own presentation.
  useEffect(() => {
    if (!active) return
    setPresentation({ kind: 'leading' })
    return () => { setPresentation({ kind: 'rail' }) }
  }, [active, setPresentation])
  useEffect(() => {
    if (!active) return
    if (model !== undefined && citedVideoCount === 1 && model.inputModes.includes('video-reference')) {
      autoVideoReference.current = true
      if (settings.inputMode === 'references') actions.setInputMode('video-reference')
      return
    }
    if (citedVideoCount === 0 && autoVideoReference.current) {
      autoVideoReference.current = false
      if (settings.inputMode === 'video-reference') actions.setInputMode('references')
    }
  }, [active, actions, citedVideoCount, model, settings.inputMode])
  useEffect(() => registerSubmitInterceptor(async (request) => {
    const { active, settings, model, ready } = current.current
    if (request.composerFocus !== undefined && request.composerFocus.id !== VIDEO_TOOL_ID) return null
    if (!active) return request.composerFocus?.id === VIDEO_TOOL_ID ? { kind: 'error', text: t('submit.modeChanged') } : null
    if (!ready || model === undefined) return { kind: 'error', text: t('models.unavailable') }
    if (settings.requireModelSelection) return { kind: 'error', text: t('models.choose') }
    if (!request.text.trim()) return { kind: 'error', text: t('submit.promptRequired') }
    const aspectRatio = settings.aspectRatio ?? model.defaults.aspectRatio
    const resolution = settings.resolution ?? model.defaults.resolution
    const range = model.resolutions.find(value => value.id === resolution)
    if (!model.aspectRatios.includes(aspectRatio) || range === undefined || !Number.isInteger(settings.duration)
      || settings.duration < range.minSeconds || settings.duration > range.maxSeconds) return { kind: 'error', text: t('parameters.invalid') }
    const mentions = request.references.filter(isCitedVideo)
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
    }, { ...settings, inputMode, maxImages: model.maxImages, acceptsReferenceVideo: model.inputModes.includes('video-reference') })
  }), [registerSubmitInterceptor, send, t])

  if (focus !== null && !active) return null
  if (!active) return <ModeChip><ModeChip.Segment kind="identity" label={t('composer.open')}
    icon={<IconVideoGenerateOutlineRegular size={14} />} onClick={activate}>{t('chip.label')}</ModeChip.Segment></ModeChip>
  const ratio = settings.aspectRatio ?? model?.defaults.aspectRatio
  const resolution = settings.resolution ?? model?.defaults.resolution
  const unsupportedMode = model !== undefined
    && (!model.inputModes.includes(settings.inputMode) || (!model.inputModes.includes('video-reference') && citedVideoCount > 0))
  // oxlint-disable-next-line typescript/no-non-null-assertion -- VideoDock.module.css declares .videoChip
  const videoChipClass = css.videoChip!
  return <div className={css.entry}>
    <ModeChip focused className={videoChipClass}>
      {renderSlotChain('conversation.video-generation.identity', {
        label: t('chip.label'), expanded: open === 'mode', onToggle: toggleMode, onClose: closeMenu, onReturn: activate,
      }, { fallback: <ModeChip.Segment kind="identity" label={t('title')} icon={<IconVideoGenerateOutlineRegular size={14} />}>
        <span className={css.compactLabel}>{t('chip.label')}</span>
      </ModeChip.Segment> })}
      <Menu open={open === 'model'} portal side="top" compact listClassName={css.modelMenu} onClose={closeMenu}
        anchor={<ModeChip.Segment kind="param" label={t('models.label')} expanded={open === 'model'} icon={<IconSparkleRegular size={14} />}
          onClick={toggleModelMenu}>
          <span className={css.modelLabel}>{settings.requireModelSelection ? t('models.choose') : model?.displayName ?? t('models.label')}</span>
        </ModeChip.Segment>}
        selectedId={settings.requireModelSelection ? undefined : model?.id}
        items={models.map(candidate => ({ id: candidate.id, label: candidate.displayName }))}
        onSelect={selectModel} />
      <Menu open={open === 'parameters'} portal side="top" compact listClassName={css.parameterMenu} onClose={closeMenu}
        anchor={<ModeChip.Segment kind="param" label={t('composer.settings')} expanded={open === 'parameters'} icon={<IconSlidersTwoOutlineRegular size={14} />}
          onClick={toggleParametersMenu}>
          <span className={css.summaryLabel}>
            {ratio ?? '—'}<span className={css.summaryResolution}> · {resolution ?? '—'}</span> · {t('composer.seconds', { n: settings.duration })}
          </span>
        </ModeChip.Segment>}>
        <section className={css.dock} onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}>
          {model !== undefined && <>
            <div className={css.sectionGroup}>
              <span className={css.sectionHeading} aria-hidden="true">{t('composer.orientation')}</span>
              <div className={css.ratioChoices} role="group" aria-label={t('composer.orientation')} data-wide={model.aspectRatios.length > 2 || undefined}>
                {model.aspectRatios.map(value => <button type="button" key={value} className={css.ratioChoice} aria-pressed={ratio === value}
                  onClick={() => { actions.setAspectRatio(value) }}>
                  <span className={css.ratioGlyph} aria-hidden="true"><span className={css.ratioFrame} data-ratio={value} style={{ aspectRatio: value.replace(':', ' / ') }} /></span>
                  <span>{value}</span>
                </button>)}
              </div>
            </div>
            <div className={css.sectionGroup}>
              <span className={css.sectionHeading} aria-hidden="true">{t('composer.resolution')}</span>
              <SegmentedControl id="video-resolution" label={t('composer.resolution')}
                value={resolution ?? model.defaults.resolution}
                options={model.resolutions.map(value => ({ value: value.id, label: value.id }))}
                onChange={changeResolution}
                className={css.resolutionControl} />
            </div>
            <VideoDuration useStore={useStore} actions={actions} t={t} model={model} />
          </>}
        </section>
      </Menu>
      <ModeChip.Exit label={t('composer.close')} onClick={exit} />
    </ModeChip>
    {unsupportedMode && <p className={css.error} role="alert">{t('materials.unsupported')}</p>}
    {!ready && catalog.status !== 'loading' && <div className={css.catalogError} role="alert"><span>{t('models.unavailable')}</span>
      <Button variant="outline" size="sm" onClick={reloadModels}>{t('models.retry')}</Button></div>}
  </div>
}
