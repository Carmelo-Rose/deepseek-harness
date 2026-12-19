/** Review published script selections or original-audio pause-trim variants. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { View } from './wire.ts'
import type { ScriptCutKey } from './locales.ts'
import type { PrefillResult } from './prefill.ts'
import { logUiAction, uiActionTarget, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { TrimResult } from './TrimResult.tsx'
import css from './Review.module.css'

/** Business operations available to the review panel. */
export interface ReviewInjected {
  pollIntervalMs: number
  read: (id: string, version?: number) => Promise<View>
  send: (message: string, steer?: boolean, jobId?: string) => Promise<void>
  /** Fill the owning session's empty composer without sending. */
  prefill: (message: string) => PrefillResult
  /** Focus the owning session's composer. */
  focusInput: () => void
  /** Local click log. */
  recordUiAction?: UiActionRecorder
}
type Props = PropsRuntime<'sidebar.right.pane.tab'> & InjectFace<ReviewInjected> & PropsLocale<'scriptCut'>
const stages = new Set(['created', 'indexing', 'timing', 'selecting', 'rendering', 'checking', 'reviewing', 'ready', 'failed', 'stopped', 'interrupted'])
const intents = ['replace', 'match', 'extend', 'shorten'] as const
type Intent = typeof intents[number]
/**
 * Render published media while a replacement is prepared separately.
 * @param props - task reader, logged message sender and sidebar occurrence.
 * @returns dual players, sentence controls, candidates and checks.
 */
export function Review({ useTabInfo, read, send, prefill, focusInput, pollIntervalMs, recordUiAction, t }: Props) {
  const tab = useTabInfo()
  const id = new URL(tab.tab.navigation.address).pathname.slice(1)
  const [view, setView] = useState<View | null>(null)
  const [version, setVersion] = useState<number | undefined>()
  const [selected, setSelected] = useState(1)
  const [edit, setEdit] = useState<number | null>(null)
  const [request, setRequest] = useState('')
  const [intent, setIntent] = useState<Intent | null>(null)
  const [candidate, setCandidate] = useState<readonly [number, number] | null>(null)
  const [draftNotice, setDraftNotice] = useState<Exclude<PrefillResult, 'filled'> | null>(null)
  const [failed, setFailed] = useState(false)
  const [sending, setSending] = useState(false)
  const [voiceOn, setVoiceOn] = useState(true)
  const [captionsOn, setCaptionsOn] = useState(true)
  const [caption, setCaption] = useState('')
  const [playing, setPlaying] = useState(false)
  const preview = useRef<HTMLVideoElement>(null)
  const voice = useRef<HTMLAudioElement>(null)
  const original = useRef<HTMLVideoElement>(null)
  const previewEnd = useRef<number | null>(null)
  const originalEnd = useRef<number | null>(null)
  const lastVersion = useRef<string | null>(null)
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      try {
        const next = await read(id, version)
        if (disposed) return
        setView(next); setFailed(false)
      } catch (_error: unknown) {
        // The query notice retains already loaded media; the next refresh retries.
        if (!disposed) setFailed(true)
      }
      if (!disposed) timer = setTimeout(() => { void refresh() }, pollIntervalMs)
    }
    void refresh()
    return () => { disposed = true; if (timer !== undefined) clearTimeout(timer) }
  }, [id, version, read, pollIntervalMs])
  // Reset before the new revision becomes interactive so its first edit cannot be cleared by a late effect.
  useLayoutEffect(() => {
    if (view === null) return
    const revision = `${id}:${view.selectedVersion}:${view.currentVersion}`
    if (lastVersion.current === revision) return
    lastVersion.current = revision
    previewEnd.current = null; originalEnd.current = null
    setEdit(null); setRequest(''); setIntent(null); setCandidate(null); setDraftNotice(null)
  }, [view])
  useEffect(() => {
    if (version !== undefined && view?.currentVersion === version) setVersion(undefined)
  }, [version, view?.currentVersion])
  // The reference cut has no audio: the review voice follows its clock and captions follow the voice intervals.
  const follow = useCallback((): void => {
    const video = preview.current
    if (video === null || view === null) return
    const now = video.currentTime
    setCaption(view.beats.find(beat => now >= beat.vo[0] && now < beat.vo[1])?.text ?? '')
    const audio = voice.current
    if (audio !== null && Math.abs(audio.currentTime - now) > 0.15) audio.currentTime = now
  }, [view])
  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function tick() { follow(); frame = requestAnimationFrame(tick) })
    return () => { cancelAnimationFrame(frame) }
  }, [playing, follow])
  const startVoice = (): void => {
    const video = preview.current
    const audio = voice.current
    setPlaying(true)
    if (video === null || audio === null) return
    audio.currentTime = video.currentTime; audio.playbackRate = video.playbackRate
    // A blocked voice leaves the silent reference cut playing; the toggle and player stay usable.
    void audio.play().catch(() => undefined)
  }
  const stopVoice = (): void => { setPlaying(false); voice.current?.pause(); follow() }
  const emit = async (message: string, steer = false): Promise<boolean> => {
    setSending(true)
    try {
      await send(message, steer, steer ? view?.jobId ?? undefined : undefined)
      setEdit(null); setRequest(''); setFailed(false)
      return true
    } catch (_error: unknown) {
      // Admission failure retains the requirement and the published video.
      setFailed(true)
      return false
    } finally { setSending(false) }
  }
  const play = useCallback((kind: 'preview' | 'source', range: readonly [number, number]): void => {
    const player = kind === 'preview' ? preview.current : original.current
    if (player === null) return
    if (kind === 'preview') { original.current?.pause(); previewEnd.current = range[1] } else { preview.current?.pause(); originalEnd.current = range[1] }
    player.currentTime = range[0]
    void player.play().catch(() => { setFailed(true) })
  }, [])
  const busy = view !== null && !['ready', 'failed', 'stopped', 'interrupted'].includes(view.stage)
  const chooseEdit = useCallback((beatId: number, range: readonly [number, number] | null): void => {
    if (edit !== beatId) setRequest('')
    setSelected(beatId); setEdit(beatId); setIntent(null); setCandidate(range); setDraftNotice(null)
  }, [edit])
  const handleStop = useCallback((): void => {
    if (view === null) return
    void emit(t(view.mode === 'trim' ? 'request.stop.trim' : 'request.stop', { id }), true)
  }, [emit, id, t, view])
  const handleRetry = useCallback((): void => {
    if (view === null) return
    logUiAction(recordUiAction, 'script-cut', 'retry', uiActionTarget(id))
    void emit(t(view.mode === 'trim' ? 'request.retry.trim' : 'request.retry', { id }))
  }, [emit, id, recordUiAction, t, view])
  const handleRestore = useCallback((): void => {
    if (view === null || version === undefined) return
    void emit(t('request.restore', { id, base: view.currentVersion, version }))
  }, [emit, id, t, version, view])
  const toggleVoice = useCallback((): void => { setVoiceOn(!voiceOn) }, [voiceOn])
  const toggleCaptions = useCallback((): void => { setCaptionsOn(!captionsOn) }, [captionsOn])
  if (view === null) return <div className={css.empty} role="status">{failed ? t('failed') : <StateDot state="ongoing" />}</div>
  const verdict = view.versions.find(v => v.version === view.selectedVersion)?.review ?? ''
  const trim = view.trim
  const trimMode = view.mode === 'trim'
  return <section className={css.panel} aria-label={t('review')}>
    <div className={css.header}>
      <div className={css.actions}>
        <span>{view.sourceName}</span><span>{t(view.mode === 'trim' ? 'mode.trim' : 'mode.pick')}</span><span role="status">{stages.has(view.stage) ? t(`stage.${view.stage}` as ScriptCutKey) : view.stage}</span>
        {busy && <Button size="sm" disabled={sending} onClick={handleStop}>{t('stop')}</Button>}
        {['failed', 'stopped', 'interrupted'].includes(view.stage)
          && <Button size="sm" disabled={sending} onClick={handleRetry}>{t('retry')}</Button>}
      </div>
      {failed && <div className={css.notice} role="alert">{t('failed')}</div>}
      {!trimMode && view.error !== '' && <details><summary>{t('failureDetails')}</summary><pre className={css.notice}>{view.error}</pre></details>}
      {!trimMode && <label className={css.actions}>{t('version')}<select value={version ?? ''} onChange={(event) =>{  setVersion(event.target.value === '' ? undefined : Number(event.target.value)) }}><option value="">{t('current')} · {view.currentVersion}</option>{view.versions.map(v => <option key={v.version} value={v.version}>{v.version} · {v.createdAt}</option>)}</select></label>}
      {version !== undefined && version !== view.currentVersion
        && <Button size="sm" disabled={busy || sending} onClick={handleRestore}>{t('restore')}</Button>}
      {!trimMode && verdict !== '' && <details className={css.verdict} open><summary>{t('verdict')}</summary><p>{verdict}</p></details>}
    </div>
    {(view.selectedVersion === 0 || (trimMode && trim === null)) && <p>{t('empty')}</p>}
    {view.selectedVersion !== 0 && trimMode && trim !== null && <div className={css.trimContent}>
      <TrimResult view={view} t={t} version={version} onVersion={setVersion} sending={sending} showRetry={false} />
    </div>}
    {view.selectedVersion !== 0 && !trimMode && <>
      <div className={css.players}>
        <figure><figcaption>{t('preview')}</figcaption>
          <div className={css.stage}>
            <video key={`preview-${view.selectedVersion}`} ref={preview} src={view.media.cut} controls preload="metadata" onLoadedMetadata={() => { const beat = view.beats.find(b => b.id === selected); if (preview.current !== null && beat !== undefined) preview.current.currentTime = beat.out[0] }} onPlay={startVoice} onPause={stopVoice} onSeeked={follow} onRateChange={() => { if (voice.current !== null && preview.current !== null) voice.current.playbackRate = preview.current.playbackRate }} onTimeUpdate={() => { follow(); if (preview.current !== null && previewEnd.current !== null && preview.current.currentTime >= previewEnd.current) { preview.current.pause(); preview.current.currentTime = Math.max(0, previewEnd.current - 0.001); previewEnd.current = null } }} />
            {captionsOn && caption !== '' && <div className={css.caption}>{caption}</div>}
          </div>
          <audio key={`voice-${view.selectedVersion}`} ref={voice} src={view.media.voice} preload="auto" muted={!voiceOn} />
          <div className={css.toggles}>
            <Button size="sm" variant={voiceOn ? 'primary' : 'outline'} aria-pressed={voiceOn}
              onClick={toggleVoice}>{t('voice')}</Button>
            <Button size="sm" variant={captionsOn ? 'primary' : 'outline'} aria-pressed={captionsOn}
              onClick={toggleCaptions}>{t('captions')}</Button>
          </div>
          <small>{t('overlayHint')}</small>
        </figure>
        <figure><figcaption>{t('original')}</figcaption><video key={`source-${view.selectedVersion}`} ref={original} src={view.media.source} controls preload="metadata" onTimeUpdate={() => { if (original.current !== null && originalEnd.current !== null && original.current.currentTime >= originalEnd.current) { original.current.pause(); original.current.currentTime = Math.max(0, originalEnd.current - 0.001); originalEnd.current = null } }} /></figure>
      </div>
      <div className={css.actions}><a href={view.media.reference}>{t('reference')}</a><a href={view.media.sample}>{t('sample')}</a><a href={view.media.report}>{t('report')}</a><a href={view.media.edl}>{t('edl')}</a></div>
      <div className={css.sentences}>
        {view.beats.map(beat => <BeatCard key={beat.id} beat={beat}
          isSelected={selected === beat.id} isEditing={edit === beat.id}
          busy={busy} sending={sending} currentVersion={view.currentVersion} selectedVersion={view.selectedVersion}
          intent={intent} candidate={candidate} request={request} draftNotice={draftNotice}
          id={id} t={t}
          setSelected={setSelected} setEdit={setEdit} setRequest={setRequest}
          setIntent={setIntent} setCandidate={setCandidate} setDraftNotice={setDraftNotice}
          play={play} chooseEdit={chooseEdit} prefill={prefill} focusInput={focusInput} />)}
        <details><summary>{t('checks')}</summary>{view.checks.map((check, i) => <p key={i}>{check.level} · {check.check} {check.detail}</p>)}</details>
      </div>
    </>}
  </section>
}

type Beat = View['beats'][number]
type DraftNotice = Exclude<PrefillResult, 'filled'>

function BeatCard({
  beat, isSelected, isEditing, busy, sending, currentVersion, selectedVersion,
  intent, candidate, request, draftNotice, id, t,
  setSelected, setEdit, setRequest, setIntent, setCandidate, setDraftNotice,
  play, chooseEdit, prefill, focusInput,
}: {
  beat: Beat
  isSelected: boolean
  isEditing: boolean
  busy: boolean
  sending: boolean
  currentVersion: number
  selectedVersion: number
  intent: Intent | null
  candidate: readonly [number, number] | null
  request: string
  draftNotice: DraftNotice | null
  id: string
  t: Props['t']
  setSelected: (value: number) => void
  setEdit: (value: number | null) => void
  setRequest: (value: string) => void
  setIntent: (value: Intent | null) => void
  setCandidate: (value: readonly [number, number] | null) => void
  setDraftNotice: (value: DraftNotice | null) => void
  play: (kind: 'preview' | 'source', range: readonly [number, number]) => void
  chooseEdit: (beatId: number, range: readonly [number, number] | null) => void
  prefill: ReviewInjected['prefill']
  focusInput: () => void
}) {
  const playPreview = useCallback((): void => {
    setSelected(beat.id)
    play('preview', beat.out)
  }, [beat.id, beat.out, play, setSelected])
  const playSource = useCallback((): void => {
    setSelected(beat.id)
    play('source', beat.src)
  }, [beat.id, beat.src, play, setSelected])
  const playCore = useCallback((): void => {
    setSelected(beat.id)
    if (beat.core !== null) play('source', beat.core)
  }, [beat.core, beat.id, play, setSelected])
  const playContext = useCallback((): void => {
    setSelected(beat.id)
    play('source', [Math.max(0, beat.src[0] - 1), beat.src[1] + 1])
  }, [beat.id, beat.src, play, setSelected])
  const startModify = useCallback((): void => {
    chooseEdit(beat.id, null)
  }, [beat.id, chooseEdit])
  const chooseIntent = useCallback((value: Intent): void => {
    setIntent(value)
    setCandidate(null)
    setDraftNotice(null)
  }, [setCandidate, setDraftNotice, setIntent])
  const submitEdit = useCallback((): void => {
    let action: string
    if (candidate !== null) action = t('request.candidate', { start: candidate[0], end: candidate[1] })
    else if (intent !== null) action = t(`request.${intent}`)
    else action = ''
    const result = prefill(t('request.modify', {
      id, version: currentVersion, beat: beat.id, request: [action, request.trim()].filter(Boolean).join('\n'),
    }))
    if (result !== 'filled') { setDraftNotice(result); return }
    setEdit(null); setRequest(''); setIntent(null); setCandidate(null); setDraftNotice(null); focusInput()
  }, [beat.id, candidate, currentVersion, focusInput, id, intent, prefill, request, setCandidate, setDraftNotice,
    setEdit, setIntent, setRequest, t])
  const cancelEdit = useCallback((): void => {
    setEdit(null)
    setDraftNotice(null)
  }, [setDraftNotice, setEdit])
  const playRange = useCallback((start: number, end: number): void => {
    play('source', [start, end])
  }, [play])
  const chooseRange = useCallback((start: number, end: number): void => {
    chooseEdit(beat.id, [start, end])
  }, [beat.id, chooseEdit])
  const versionLocked = busy || sending || selectedVersion !== currentVersion
  return <article className={css.beat} data-selected={isSelected}>
    <h3>{beat.id} · {beat.text}</h3>
    <span>{beat.support} · {t('range', { start: beat.src[0].toFixed(2), end: beat.src[1].toFixed(2) })}</span>
    {beat.sync.length > 0 && <ul className={css.sync}>{beat.sync.map(item => <li key={item.word} data-must={item.must}>
      {t(item.delta > 0 ? 'sync.late' : 'sync.early', { word: item.word, delta: Math.abs(item.delta).toFixed(2) })}
      {item.must && <strong> · {t('sync.must')}</strong>}
    </li>)}</ul>}
    <dl><dt>{t('action')}</dt><dd>{beat.action}</dd><dt>{t('reason')}</dt><dd>{beat.reason}</dd>
      {beat.gap !== '' && <><dt>{t('gap')}</dt><dd className={css.notice}>{beat.gap}</dd></>}</dl>
    <div className={css.actions}>
      <Button size="sm" onClick={playPreview}>{t('play')}</Button>
      <Button size="sm" onClick={playSource}>{t('clip')}</Button>
      {beat.core !== null && <Button size="sm" onClick={playCore}>{t('core')}</Button>}
      <Button size="sm" onClick={playContext}>{t('context')}</Button>
      <Button size="sm" disabled={versionLocked} onClick={startModify}>{t('modify')}</Button>
    </div>
    {isEditing && <div className={css.form}>
      <div className={css.actions} role="group" aria-label={t('intent')}>
        {intents.map(value => <IntentOption key={value} value={value} active={intent === value}
          disabled={busy || sending} label={t(`intent.${value}`)} onSelect={chooseIntent} />)}
      </div>
      {candidate !== null && <span>{t('selectedCandidate', { start: candidate[0], end: candidate[1] })}</span>}
      <textarea aria-label={t('edit')} placeholder={t('edit')} value={request}
        onChange={(event) => { setRequest(event.target.value) }} />
      <span>{t('draftHint')}</span>
      {draftNotice !== null && <span role="alert">{t(`draft.${draftNotice}`)}</span>}
      <div className={css.actions}>
        <Button size="sm" disabled={versionLocked || (intent === null && candidate === null && request.trim() === '')}
          onClick={submitEdit}>{t('submit')}</Button>
        <Button size="sm" onClick={cancelEdit}>{t('cancel')}</Button>
      </div>
    </div>}
    {beat.alt.length > 0 && <details><summary>{t('alternatives')}</summary>
      {beat.alt.map(([start, end, reason], i) => <AlternativeOption key={i} start={start} end={end}
        label={t('candidate', { start, end, reason })} useLabel={t('useCandidate')} disabled={versionLocked}
        onPlay={playRange} onChoose={chooseRange} />)}
    </details>}
  </article>
}

function IntentOption({ value, active, disabled, label, onSelect }: {
  value: Intent
  active: boolean
  disabled: boolean
  label: string
  onSelect: (value: Intent) => void
}) {
  const select = useCallback((): void => { onSelect(value) }, [onSelect, value])
  return <Button size="sm" variant={active ? 'primary' : 'outline'} aria-pressed={active} disabled={disabled}
    onClick={select}>{label}</Button>
}

function AlternativeOption({ start, end, label, useLabel, disabled, onPlay, onChoose }: {
  start: number
  end: number
  label: string
  useLabel: string
  disabled: boolean
  onPlay: (start: number, end: number) => void
  onChoose: (start: number, end: number) => void
}) {
  const playCandidate = useCallback((): void => { onPlay(start, end) }, [end, onPlay, start])
  const chooseCandidate = useCallback((): void => { onChoose(start, end) }, [end, onChoose, start])
  return <div className={css.actions}>
    <Button size="sm" onClick={playCandidate}>{label}</Button>
    <Button size="sm" disabled={disabled} onClick={chooseCandidate}>{useLabel}</Button>
  </div>
}
