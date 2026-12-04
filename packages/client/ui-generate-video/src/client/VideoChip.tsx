/** Compact model, output and material controls for direct video generation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Checkbox, IconPaperclipOutlineRegular, IconSlidersTwoOutlineRegular, IconSparkleRegular, IconVideoGenerateOutlineRegular, Menu, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'
import { VIDEO_TOOL_ID, VIDEO_TEMPLATE_IDS, audioReferences, type createVideoStore, type VideoSettings } from './settings.ts'
import { VideoDock } from './VideoDock.tsx'
import { VideoDuration } from './VideoDuration.tsx'
import { VideoTemplates } from './VideoTemplates.tsx'
import css from './VideoDock.module.css'

/** Material choices captured before asynchronous upload starts. */
export type VideoMaterialSelection = Pick<VideoSettings, 'inputMode' | 'useImages' | 'audioUrls' | 'firstFrameIndex' | 'lastFrameIndex' | 'startSeconds' | 'requireAudio'> & { maxImages: number }
/** Composer operations supplied by the plugin registration. */
export interface VideoChipInjected extends ComposerToolChipInjected {
  setPlaceholder: (text: string | null) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  send: (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'input'>, materials: VideoMaterialSelection) => Promise<SubmitOutcome>
  remake: (request: ComposerSubmitRequest, notes: string) => Promise<SubmitOutcome>
  reloadModels: () => void
}
/** Slot-derived video entry props. */
export type VideoChipProps = PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createVideoStore>> & InjectFace<VideoChipInjected> & PropsLocale<'generateVideo'>
  & PropsRenderSlots<'conversation.video-generation.identity'>

/** Keep the video shortcut on the remake menu, and direct controls on a restored generation.
 * @param props - Session draft controls and provider catalog supplied by the composer.
 * @returns An idle entry, a remake shell, a direct composer, or null while another mode is active.
 */
export function VideoChip({ useToolFocus, useStore, actions, setFocus, setPlaceholder, registerSubmitInterceptor,
  registerActivation, send, remake, reloadModels, t, useInput, inputActions, pickAttachments, useResource,
  renderSlotChain }: VideoChipProps) {
  const focus = useToolFocus(value => value)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const input = useInput(value => value)
  const catalog = useResource<'video-models'>(active ? 'dsh-resource://video-models/catalog' : '')
  const hat = settings.workflow === 'hat-reference-v1'
  const models = catalog.value?.models ?? []
  const model = models.find(value => value.id === (hat ? 'minimax-h3' : settings.model ?? catalog.value?.defaultModel))
  const ready = catalog.status === 'live' && catalog.value?.configured === true && model !== undefined
  const current = useRef({ active, settings, model, ready })
  current.current = { active, settings, model, ready }
  const [open, setOpen] = useState<'mode' | 'model' | 'parameters' | null>(null)
  const workflowField = useRef<HTMLSelectElement>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])
  const enterEntry = useCallback(() => {
    actions.setEntryOnly(true)
    setOpen(null)
    activate()
  }, [actions, activate])
  const toggleMode = useCallback(() => { setOpen(value => value === 'mode' ? null : 'mode') }, [])
  const closeMenu = useCallback(() => { setOpen(null) }, [])
  useEffect(() => registerActivation(enterEntry), [enterEntry, registerActivation])
  useEffect(() => {
    if (active && open === 'mode') workflowField.current?.focus({ preventScroll: true })
  }, [active, open])
  useEffect(() => {
    if (!active) return
    setPlaceholder(t(hat ? 'composer.hatPlaceholder' : 'composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, hat, setPlaceholder, t])
  useEffect(() => registerSubmitInterceptor(async (request) => {
    const { active, settings, model, ready } = current.current
    if (request.composerFocus !== undefined && request.composerFocus.id !== VIDEO_TOOL_ID) return null
    if (!active) return request.composerFocus?.id === VIDEO_TOOL_ID ? { kind: 'error', text: t('submit.modeChanged') } : null
    if (settings.entryOnly) return { kind: 'error', text: t('submit.chooseRemake') }
    if (!ready || model === undefined) return { kind: 'error', text: t('models.unavailable') }
    if (settings.workflow === 'hat-reference-v1') return remake(request, request.text.trim())
    if (settings.requireModelSelection) return { kind: 'error', text: t('models.choose') }
    if (!request.text.trim()) return { kind: 'error', text: t('submit.promptRequired') }
    const aspectRatio = settings.aspectRatio ?? model.defaults.aspectRatio
    const resolution = settings.resolution ?? model.defaults.resolution
    const range = model.resolutions.find(value => value.id === resolution)
    if (!model.aspectRatios.includes(aspectRatio) || range === undefined || !Number.isInteger(settings.duration)
      || settings.duration < range.minSeconds || settings.duration > range.maxSeconds) return { kind: 'error', text: t('parameters.invalid') }
    if (!model.inputModes.includes(settings.inputMode)) return { kind: 'error', text: t('materials.unsupported') }
    if (audioReferences(settings.audioUrls, model.maxAudios) === null) return { kind: 'error', text: t('materials.audioInvalid', { n: model.maxAudios }) }
    if (settings.inputMode !== 'references' && settings.audioUrls.trim()) return { kind: 'error', text: t('materials.exclusive') }
    const seed = settings.seed.trim() === '' ? undefined : Number(settings.seed)
    if (seed !== undefined && !Number.isSafeInteger(seed)) return { kind: 'error', text: t('parameters.seedInvalid') }
    if (!Number.isFinite(settings.startSeconds) || settings.startSeconds < 0) return { kind: 'error', text: t('parameters.invalid') }
    return send(request, {
      model: model.id, prompt: request.text.trim(), aspectRatio, resolution, duration: settings.duration,
      ...(seed === undefined ? {} : { seed }), ...(model.promptSkill ? { promptSkill: settings.promptSkill } : {}),
    }, { ...settings, maxImages: model.maxImages })
  }), [registerSubmitInterceptor, send, remake, t])

  if (focus !== null && !active) return null
  if (!active) return <ModeChip><ModeChip.Segment kind="identity" label={t('composer.open')}
    icon={<IconVideoGenerateOutlineRegular size={14} />} tag={t('composer.beta')} onClick={enterEntry}>{t('chip.label')}</ModeChip.Segment></ModeChip>
  if (settings.entryOnly) return <div className={css.entry}>
    <ModeChip focused className={css.videoChip ?? ''}>
      {renderSlotChain('conversation.video-generation.identity', {
        label: t('chip.label'), expanded: open === 'mode', onToggle: toggleMode, onClose: closeMenu, onReturn: activate,
      }, { fallback: <ModeChip.Segment kind="identity" label={t('chip.label')} expanded={open === 'mode'}
        icon={<IconVideoGenerateOutlineRegular size={14} />} onClick={toggleMode}>
        <span className={css.compactLabel}>{t('chip.label')}</span>
      </ModeChip.Segment> })}
      <ModeChip.Exit label={t('composer.close')} onClick={() => { setOpen(null); actions.setEntryOnly(false); setFocus(null) }} />
    </ModeChip>
  </div>
  const ratio = settings.aspectRatio ?? model?.defaults.aspectRatio
  const resolution = settings.resolution ?? model?.defaults.resolution
  return <div className={css.entry}>
    <ModeChip focused className={css.videoChip ?? ''}>
      {renderSlotChain('conversation.video-generation.identity', {
        label: t('chip.label'), expanded: open === 'mode', onToggle: toggleMode, onClose: closeMenu, onReturn: activate,
      }, { fallback: <Menu open={open === 'mode'} portal side="top" compact listClassName={css.parameterMenu} onClose={closeMenu}
        anchor={<ModeChip.Segment kind="identity" label={t('title')} expanded={open === 'mode'} icon={<IconVideoGenerateOutlineRegular size={14} />}
          onClick={toggleMode}><span className={css.compactLabel}>{t('chip.label')}</span>
        </ModeChip.Segment>}>
        <section className={css.dock} onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}>
          <label className={css.field}><span>{t('parameters.workflow')}</span><select ref={workflowField} value={settings.workflow}
            onChange={(event) => { actions.setWorkflow(event.target.value as VideoSettings['workflow']) }}>
            {VIDEO_TEMPLATE_IDS.map(id => <option value={id} key={id}>{t(id === 'standard' ? 'template.standard' : 'template.hat')}</option>)}
          </select></label>
          {model !== undefined && <>
            <details><summary>{t('composer.references')}</summary>
              <VideoDock useStore={useStore} actions={actions} t={t} model={model} attachmentCount={input.attachmentIds.length} />
            </details>
            {!hat && <>
              <details><summary>{t('composer.templates')}</summary><VideoTemplates useStore={useStore} actions={actions} t={t} hasDraft={input.draft.trim() !== ''}
                setDraft={(text) => { inputActions.setDraft(text) }} close={() => { setOpen(null) }} /></details>
              <label className={css.field}><span>{t('parameters.seed')}</span><input value={settings.seed} inputMode="numeric" onChange={(event) => { actions.setSeed(event.target.value) }} /></label>
              {model.promptSkill && <Checkbox checked={settings.promptSkill} onChange={actions.setPromptSkill} label={t('parameters.optimize')} />}
            </>}
          </>}
        </section>
      </Menu> })}
      <Menu open={open === 'model'} portal side="top" compact onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('models.label')} expanded={open === 'model'} icon={<IconSparkleRegular className={css.compactGlyph} />}
          onClick={() => { setOpen(open === 'model' ? null : 'model') }}>
          {!hat && settings.requireModelSelection ? t('models.choose') : model?.displayName ?? t('models.label')}
        </ModeChip.Segment>}
        selectedId={settings.requireModelSelection && !hat ? undefined : model?.id}
        items={models.map(candidate => ({ id: candidate.id, disabled: hat, label: candidate.displayName }))}
        onSelect={(id) => {
          const candidate = models.find(value => value.id === id)
          if (candidate === undefined) return
          actions.setModel(candidate)
          setOpen(null)
        }} />
      <Menu open={open === 'parameters'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('composer.settings')} expanded={open === 'parameters'} icon={<IconSlidersTwoOutlineRegular className={css.compactGlyph} />}
          onClick={() => { setOpen(open === 'parameters' ? null : 'parameters') }}>
          {hat ? t('template.hatShort') : <>{ratio ?? '—'}<span className={css.summaryResolution}> · {resolution ?? '—'}</span> · {t('composer.seconds', { n: settings.duration })}</>}
        </ModeChip.Segment>}>
        <section className={css.dock} onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}>
          {hat ? <p className={css.hint}>{t('template.hat.output')}</p> : model !== undefined && <>
            <span className={css.sectionHeading} aria-hidden="true">{t('composer.orientation')}</span>
            <div className={css.ratioChoices} role="group" aria-label={t('composer.orientation')} data-wide={model.aspectRatios.length > 2 || undefined}>
              {model.aspectRatios.map(value => <button type="button" key={value} className={css.ratioChoice} aria-pressed={ratio === value}
                onClick={() => { actions.setAspectRatio(value) }}>
                <span className={css.ratioGlyph} aria-hidden="true"><span className={css.ratioFrame} data-ratio={value} style={{ aspectRatio: value.replace(':', ' / ') }} /></span>
                <span>{value}</span>
              </button>)}
            </div>
            <div className={css.outputFields}>
              <label className={css.outputField}><span>{t('composer.resolution')}</span><select value={resolution} onChange={(event) => { actions.setResolution(event.target.value as VideoResolution) }}>
                {model.resolutions.map(value => <option key={value.id} value={value.id}>{value.id}</option>)}
              </select></label>
              <VideoDuration useStore={useStore} actions={actions} t={t} model={model} />
            </div>
          </>}
        </section>
      </Menu>
      <ModeChip.Segment kind="param" label={t('materials.add')} icon={<IconPaperclipOutlineRegular size={14} />} onClick={() => {
        setOpen(null)
        pickAttachments(() => { actions.setUseImages(true) })
      }}>{input.attachmentIds.length > 0 ? input.attachmentIds.length : undefined}</ModeChip.Segment>
      <ModeChip.Exit label={t('composer.close')} onClick={() => { setOpen(null); setFocus(null) }} />
    </ModeChip>
    {!hat && model !== undefined && !model.inputModes.includes(settings.inputMode) && <p className={css.error} role="alert">{t('materials.unsupported')}</p>}
    {!ready && catalog.status !== 'loading' && <div className={css.catalogError} role="alert"><span>{t('models.unavailable')}</span>
      <Button variant="outline" size="sm" onClick={reloadModels}>{t('models.retry')}</Button></div>}
  </div>
}
