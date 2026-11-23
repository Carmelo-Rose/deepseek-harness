/** Compact model, output and material controls for direct video generation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button, Checkbox, IconVideoGenerateOutlineRegular, IconPaperclipOutlineRegular, Menu, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerAttachmentPresentation, ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest, VideoAspectRatio, VideoInputMode, VideoModelDescriptor, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'
import { VIDEO_TOOL_ID, VIDEO_TEMPLATE_IDS, audioReferences, frameRoleDecision, materialAttachmentIds, videoModelAdjustment, type createVideoStore, type VideoSettings } from './settings.ts'
import { VideoDock } from './VideoDock.tsx'
import { VideoDuration } from './VideoDuration.tsx'
import { VideoTemplates } from './VideoTemplates.tsx'
import css from './VideoDock.module.css'

/** Material choices captured before asynchronous upload starts. */
export type VideoMaterialSelection = Pick<VideoSettings, 'inputMode' | 'useImages' | 'audioUrls' | 'firstFrameIndex' | 'lastFrameIndex' | 'startSeconds' | 'requireAudio' | 'frameFirstId' | 'frameLastId'> & { maxImages: number }
/** Composer operations supplied by the plugin registration. */
export interface VideoChipInjected extends ComposerToolChipInjected {
  setPlaceholder: (text: string | null) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  send: (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'input'>, materials: VideoMaterialSelection) => Promise<SubmitOutcome>
  remake: (request: ComposerSubmitRequest, notes: string) => Promise<SubmitOutcome>
  reloadModels: () => void
  /** Switch the attachment row while this entry is the active video draft. */
  setPresentation?: (presentation: ComposerAttachmentPresentation) => void
  /** Read the presentation this entry last published. */
  readPresentation?: () => ComposerAttachmentPresentation
}
/** Slot-derived video entry props. */
export type VideoChipProps = PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createVideoStore>> & InjectFace<VideoChipInjected> & PropsLocale<'generateVideo'>

/** Keep model-specific controls within one composer entry. */
export function VideoChip({ useToolFocus, useStore, actions, setFocus, setPlaceholder, registerSubmitInterceptor,
  registerActivation, send, remake, reloadModels, setPresentation, readPresentation, t, useInput, inputActions, pickAttachments, useResource }: VideoChipProps) {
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
  const [open, setOpen] = useState<'model' | 'parameters' | 'references' | 'add' | null>(null)
  const [pendingModel, setPendingModel] = useState<VideoModelDescriptor | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])
  const wasActive = useRef(active)
  const modeRef = useRef<HTMLButtonElement>(null)
  const idleRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const seenFocus = useRef(settings.focusAdd)
  const showMaterials = active && !hat && settings.inputMode !== 'video-reference'
  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => {
    if (!active) return
    setPlaceholder(t(hat ? 'composer.hatPlaceholder' : 'composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, hat, setPlaceholder, t])
  useEffect(() => {
    if (!showMaterials || setPresentation === undefined) return
    setPresentation({ kind: 'video' })
    return () => {
      if (readPresentation?.().kind === 'video') setPresentation({ kind: 'rail' })
    }
  }, [showMaterials, setPresentation, readPresentation])
  useEffect(() => {
    const previous = wasActive.current
    wasActive.current = active
    if (!previous && active) modeRef.current?.focus({ preventScroll: true })
    if (previous && !active) {
      const button = idleRef.current?.querySelector('button')
      if (button instanceof HTMLButtonElement) button.focus({ preventScroll: true })
    }
  }, [active])
  useEffect(() => {
    if (settings.focusAdd === seenFocus.current) return
    seenFocus.current = settings.focusAdd
    addRef.current?.focus({ preventScroll: true })
  }, [settings.focusAdd])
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
    if (!model.inputModes.includes(settings.inputMode)) return { kind: 'error', text: t('materials.unsupported') }
    if (audioReferences(settings.audioUrls, model.maxAudios) === null) return { kind: 'error', text: t('materials.audioInvalid', { n: model.maxAudios }) }
    if (settings.inputMode !== 'references' && settings.audioUrls.trim()) return { kind: 'error', text: t('materials.exclusive') }
    const seed = settings.seed.trim() === '' ? undefined : Number(settings.seed)
    if (seed !== undefined && !Number.isSafeInteger(seed)) return { kind: 'error', text: t('parameters.seedInvalid') }
    if (!Number.isFinite(settings.startSeconds) || settings.startSeconds < 0) return { kind: 'error', text: t('parameters.invalid') }
    const attachmentIds = materialAttachmentIds(settings, request.attachmentIds)
    if (settings.inputMode === 'frames') {
      const decision = frameRoleDecision(settings, attachmentIds)
      if (!decision.ok && decision.reason === 'roles') return { kind: 'error', text: t('materials.framesRoles') }
    }
    return send({ ...request, attachmentIds }, {
      model: model.id, prompt: request.text.trim(), aspectRatio, resolution, duration: settings.duration,
      ...(seed === undefined ? {} : { seed }), ...(model.promptSkill ? { promptSkill: settings.promptSkill } : {}),
    }, { ...settings, maxImages: model.maxImages, firstFrameIndex: 0, lastFrameIndex: 1 })
  }), [registerSubmitInterceptor, send, remake, t])

  if (focus !== null && !active) return null
  if (!active) return <div ref={idleRef}><ModeChip><ModeChip.Segment kind="identity" label={t('composer.open')}
    icon={<IconVideoGenerateOutlineRegular size={14} />} tag={t('composer.beta')} onClick={activate}>{t('chip.label')}</ModeChip.Segment></ModeChip></div>
  const ratio = settings.aspectRatio ?? model?.defaults.aspectRatio
  const resolution = settings.resolution ?? model?.defaults.resolution
  const modes: VideoInputMode[] = model === undefined ? [] : [
    ...model.inputModes,
    ...(model.inputModes.includes(settings.inputMode) ? [] : [settings.inputMode]),
  ]
  const changeModel = (candidate: VideoModelDescriptor): void => {
    const automatic = model?.id === 'minimax-h3' && candidate.id === 'wan-3.0'
    const range = candidate.resolutions.find(value => value.id === resolution)
    const incompatible = ratio !== undefined && (!candidate.aspectRatios.includes(ratio) || range === undefined
      || settings.duration < range.minSeconds || settings.duration > range.maxSeconds)
    if (automatic || !incompatible) {
      if (automatic && ratio !== undefined && resolution !== undefined) {
        const next = videoModelAdjustment(settings, candidate)
        const before = `${ratio} · ${resolution} · ${t('composer.seconds', { n: settings.duration })}`
        const after = `${next.aspectRatio} · ${next.resolution} · ${t('composer.seconds', { n: next.duration })}`
        const skill = settings.promptSkill && !candidate.promptSkill ? ` ${t('models.promptSkillKept')}` : ''
        setNotice(`${t('models.switched', { before, after })}${skill}`)
      }
      actions.setModel(candidate)
      setPendingModel(null)
      setOpen(null)
      return
    }
    setPendingModel(candidate)
  }
  const pickRole = (role: 'reference' | 'first' | 'last'): void => {
    setOpen(null)
    pickAttachments((picked) => {
      const [first] = picked.ids
      if (first === undefined) return
      if (role === 'reference') {
        for (const id of picked.ids) actions.addReference(id)
        return
      }
      actions.setFrame(role, first)
    })
  }
  const onModeKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const index = modes.indexOf(settings.inputMode)
    const next = modes[(index + (event.key === 'ArrowRight' ? 1 : -1) + modes.length) % modes.length]
    if (next !== undefined) actions.setInputMode(next)
  }
  const targetRange = pendingModel?.resolutions.find(value => value.id === resolution)
    ?? pendingModel?.resolutions.find(value => value.id === pendingModel.defaults.resolution)
  const nextRatio = pendingModel === null ? '' : ratio !== undefined && pendingModel.aspectRatios.includes(ratio) ? ratio : pendingModel.defaults.aspectRatio
  const addLabel = settings.inputMode === 'frames' ? t('materials.addFrames')
    : settings.inputMode === 'video-reference' ? t('materials.add') : t('materials.addReference')
  return <div className={css.entry}>
    {notice !== null && <p className={css.notice} role="status">{notice}</p>}
    <ModeChip focused className={css.videoChip ?? ''}>
      <ModeChip.Segment kind="identity" label={t('title')} icon={<IconVideoGenerateOutlineRegular size={14} />}><span className={css.compactLabel}>{t('chip.label')}</span></ModeChip.Segment>
      <Menu open={open === 'model'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null); setPendingModel(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('models.label')} expanded={open === 'model'} onClick={() => { setOpen(open === 'model' ? null : 'model'); setPendingModel(null) }}>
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
      <Menu open={open === 'parameters'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('composer.settings')} expanded={open === 'parameters'} onClick={() => { setOpen(open === 'parameters' ? null : 'parameters') }}>
          {hat ? t('template.hatShort') : `${ratio ?? '—'} · ${resolution ?? '—'} · ${t('composer.seconds', { n: settings.duration })}`}
        </ModeChip.Segment>}>
        <section className={css.dock} onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}>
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
            <VideoDuration useStore={useStore} actions={actions} t={t} model={model} />
            <details><summary>{t('composer.templates')}</summary><VideoTemplates useStore={useStore} actions={actions} t={t} hasDraft={input.draft.trim() !== ''}
              setDraft={(text) => { inputActions.setDraft(text) }} close={() => { setOpen(null) }} /></details>
            <VideoDock useStore={useStore} actions={actions} t={t} model={model} pickAttachments={() => { setOpen(null); pickAttachments(() => { actions.setUseImages(true) }) }} />
            <details><summary>{t('parameters.advanced')}</summary>
              <label className={css.field}><span>{t('parameters.seed')}</span><input value={settings.seed} inputMode="numeric" onChange={(event) => { actions.setSeed(event.target.value) }} /></label>
              {model.promptSkill && <Checkbox checked={settings.promptSkill} onChange={actions.setPromptSkill} label={t('parameters.optimize')} />}
            </details>
          </>}
        </section>
      </Menu>
      {hat ? <Menu open={open === 'references'} portal side="top" compact listClassName={css.parameterMenu} onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('composer.references')} expanded={open === 'references'} icon={<IconPaperclipOutlineRegular size={14} />}
          onClick={() => { setOpen(open === 'references' ? null : 'references') }}>{t('composer.references')}{input.attachmentIds.length > 0 ? ` ${input.attachmentIds.length}` : ''}</ModeChip.Segment>}>
        {model !== undefined && <div onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}><VideoDock useStore={useStore} actions={actions} t={t} model={model}
          pickAttachments={() => { setOpen(null); pickAttachments(() => { actions.setUseImages(true) }) }} /></div>}
      </Menu> : <>
        <div className={css.modeGroup} role="group" aria-label={t('materials.mode')} onKeyDown={onModeKey}>
          {modes.map(mode => <button type="button" key={mode} className={css.modeButton} aria-pressed={settings.inputMode === mode}
            ref={settings.inputMode === mode ? modeRef : undefined} onClick={() => { actions.setInputMode(mode) }}>{t(`materials.${mode}`)}</button>)}
        </div>
        {settings.inputMode === 'frames' ? <Menu open={open === 'add'} portal side="top" compact onClose={() => { setOpen(null) }}
          anchor={<button type="button" className={css.modeButton} ref={addRef} aria-expanded={open === 'add'} aria-haspopup="menu"
            onClick={() => { setOpen(open === 'add' ? null : 'add') }}>{addLabel}</button>}>
          <button type="button" className={css.modelOption} onClick={() => { pickRole('first') }}>{settings.frameFirstId === null ? t('materials.addFirst') : t('materials.replaceFirst')}</button>
          <button type="button" className={css.modelOption} onClick={() => { pickRole('last') }}>{settings.frameLastId === null ? t('materials.addLast') : t('materials.replaceLast')}</button>
        </Menu> : <button type="button" className={css.modeButton} ref={addRef}
          onClick={() => { settings.inputMode === 'references' ? pickRole('reference') : pickAttachments() }}>{addLabel}</button>}
      </>}
      <ModeChip.Exit label={t('composer.close')} onClick={() => { setOpen(null); setNotice(null); setFocus(null) }} />
    </ModeChip>
    {!ready && catalog.status !== 'loading' && <div className={css.catalogError} role="alert"><span>{t('models.unavailable')}</span>
      <Button variant="outline" size="sm" onClick={reloadModels}>{t('models.retry')}</Button></div>}
  </div>
}
