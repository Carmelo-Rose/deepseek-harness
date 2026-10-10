/** Review published script selections or original-audio pause-trim variants. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { View } from './wire.ts'
import type { ScriptCutKey } from './locales.ts'
import type { PrefillResult } from './prefill.ts'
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
export function Review({ useTabInfo, read, send, prefill, focusInput, pollIntervalMs, t }: Props) {
  const tab = useTabInfo()
  const id = new URL(tab.tab.navigation.address).pathname.slice(1)
  const [view, setView] = useState<View | null>(null)
  const [version, setVersion] = useState<number | undefined>()
  const [variantId, setVariantId] = useState<string | null>(null)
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
  useEffect(() => {
    if (view === null) return
    const revision = `${id}:${view.selectedVersion}:${view.currentVersion}`
    if (lastVersion.current === revision) return
    lastVersion.current = revision
    previewEnd.current = null; originalEnd.current = null
    setEdit(null); setRequest(''); setIntent(null); setCandidate(null); setDraftNotice(null); setVariantId(null)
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
  const play = (kind: 'preview' | 'source', range: readonly [number, number]): void => {
    const player = kind === 'preview' ? preview.current : original.current
    if (player === null) return
    if (kind === 'preview') { original.current?.pause(); previewEnd.current = range[1] } else { preview.current?.pause(); originalEnd.current = range[1] }
    player.currentTime = range[0]
    void player.play().catch(() => { setFailed(true) })
  }
  const busy = view !== null && !['ready', 'failed', 'stopped', 'interrupted'].includes(view.stage)
  const chooseEdit = (beatId: number, range: readonly [number, number] | null): void => {
    if (edit !== beatId) setRequest('')
    setSelected(beatId); setEdit(beatId); setIntent(null); setCandidate(range); setDraftNotice(null)
  }
  if (view === null) return <div className={css.empty} role="status">{failed ? t('failed') : <StateDot state="ongoing" />}</div>
  const verdict = view.versions.find(v => v.version === view.selectedVersion)?.review ?? ''
  const trim = view.trim
  const mainVariant = trim?.variants.find(item => item.id === '去停顿')
  const variant = variantId === null ? mainVariant : trim?.variants.find(item => item.id === variantId)
  const variantLabel = (keep: 'later' | 'earlier' | 'off'): string => {
    if (!trim?.retakes.some(retake => retake.auto)) return t('trim.variant.default')
    return t(keep === 'earlier' ? 'trim.variant.earlier' : keep === 'later' ? 'trim.variant.later' : 'trim.variant.default')
  }
  const cutReason = (reason: string): string => reason.split('；').map((part) => {
    if (part === '手动 --drop') return t('trim.cut.manual')
    if (part === '停顿') return t('trim.cut.pause')
    if (part === '重拍，留后一遍') return t('trim.cut.later')
    if (part === '重拍，留第一遍') return t('trim.cut.earlier')
    return part
  }).join(' · ')
  return <section className={css.panel} aria-label={t('review')}>
    <div className={css.header}>
      <div className={css.actions}>
        <span>{view.sourceName}</span><span>{t(view.mode === 'trim' ? 'mode.trim' : 'mode.pick')}</span><span role="status">{stages.has(view.stage) ? t(`stage.${view.stage}` as ScriptCutKey) : view.stage}</span>
        {busy && <Button size="sm" disabled={sending} onClick={() => { void emit(t(view.mode === 'trim' ? 'request.stop.trim' : 'request.stop', { id }), true) }}>{t('stop')}</Button>}
        {['failed', 'stopped', 'interrupted'].includes(view.stage) && <Button size="sm" disabled={sending} onClick={() => { void emit(t(view.mode === 'trim' ? 'request.retry.trim' : 'request.retry', { id })) }}>{t('retry')}</Button>}
      </div>
      {failed && <div className={css.notice} role="alert">{t('failed')}</div>}
      {view.error !== '' && <details open={view.stage === 'failed'}><summary>{t('failureDetails')}</summary><pre className={css.notice}>{view.error}</pre></details>}
      {view.mode === 'trim' ? <details className={css.trimDetails}>
        <summary>{t('trim.moreDetails')}</summary>
        <label className={css.actions}>{t('version')}<select value={version ?? ''} onChange={(event) =>{  setVersion(event.target.value === '' ? undefined : Number(event.target.value)) }}><option value="">{t('current')} · {view.currentVersion}</option>{view.versions.map(v => <option key={v.version} value={v.version}>{v.version} · {v.createdAt}</option>)}</select></label>
        {version !== undefined && version !== view.currentVersion && <Button size="sm" disabled={busy || sending} onClick={() => { void emit(t('request.restore', { id, base: view.currentVersion, version })) }}>{t('restore')}</Button>}
        {verdict !== '' && <details className={css.verdict}><summary>{t('verdict')}</summary><p>{verdict}</p></details>}
      </details> : <>
        <label className={css.actions}>{t('version')}<select value={version ?? ''} onChange={(event) =>{  setVersion(event.target.value === '' ? undefined : Number(event.target.value)) }}><option value="">{t('current')} · {view.currentVersion}</option>{view.versions.map(v => <option key={v.version} value={v.version}>{v.version} · {v.createdAt}</option>)}</select></label>
        {version !== undefined && version !== view.currentVersion && <Button size="sm" disabled={busy || sending} onClick={() => { void emit(t('request.restore', { id, base: view.currentVersion, version })) }}>{t('restore')}</Button>}
        {verdict !== '' && <details className={css.verdict} open><summary>{t('verdict')}</summary><p>{verdict}</p></details>}
      </>}
    </div>
    {view.selectedVersion === 0 ? <p>{t('empty')}</p> : view.mode === 'trim' ? trim === null || variant === undefined ? <p>{t('empty')}</p> : <div className={css.trimContent}>
      <figure className={css.trimPlayer}>
        <figcaption>{t('trim.preview', { label: variant.keep === 'earlier' ? t('trim.variant.earlier') : t('trim.variant.default') })}</figcaption>
        <video key={`trim-${view.selectedVersion}-${variant.id}`} src={variant.video} controls preload="metadata" />
        <a href={variant.download} download>{t('trim.download')}</a>
      </figure>
      {!trim.transcriptionAvailable && trim.retake !== 'off' && <p className={css.notice}>{t('trim.noTranscription')}</p>}
      <details className={css.trimDetails}>
        <summary>{t('trim.details')}</summary>
        <p className={css.trimDuration}>{t('trim.duration', { source: trim.duration.toFixed(2), output: variant.rendered.toFixed(2) })}</p>
        {trim.variants.length > 1 && <div className={css.actions} role="group" aria-label={t('trim.variants')}>
          {trim.variants.map(item => <Button key={item.id} size="sm" variant={variant.id === item.id ? 'primary' : 'outline'} aria-pressed={variant.id === item.id} onClick={() => { setVariantId(item.id) }}>
            {variantLabel(item.keep)}
          </Button>)}
        </div>}
        {trim.transcriptionAvailable && trim.retakes.length === 0 && trim.retake !== 'off' && <p>{t('trim.noRetakes')}</p>}
        {trim.retakes.length > 0 && <section aria-label={t('trim.retakes')}>
          <h3>{t('trim.retakes')}</h3>
          {trim.retakes.map((retake, index) => <p key={index}>{t(retake.auto ? 'trim.retake.auto' : 'trim.retake.manual', {
            earlierStart: retake.earlier[0].toFixed(2), earlierEnd: retake.earlier[1].toFixed(2),
            laterStart: retake.later[0].toFixed(2), laterEnd: retake.later[1].toFixed(2), similarity: (retake.similarity * 100).toFixed(0),
          })}</p>)}
        </section>}
        {variant.checkImage !== '' && <figure>
          <figcaption>{t('trim.checkImage')}</figcaption>
          <img className={css.trimImage} src={variant.checkImage} alt={t('trim.checkImageAlt')} loading="lazy" />
        </figure>}
        <section aria-label={t('trim.cuts')}>
          <h3>{t('trim.cuts')}</h3>
          {variant.cuts.length === 0 ? <p>{t('trim.noCuts')}</p> : <ol className={css.cutList}>{variant.cuts.map((cut, index) => <li key={`${cut.from}-${cut.to}-${index}`}>
            <span>{t('trim.cut.range', { start: cut.from.toFixed(2), end: cut.to.toFixed(2), duration: (cut.to - cut.from).toFixed(2) })}</span>
            <p>{cutReason(cut.reason)}</p>
          </li>)}</ol>}
        </section>
      </details>
    </div> : <>
      <div className={css.players}>
        <figure><figcaption>{t('preview')}</figcaption>
          <div className={css.stage}>
            <video key={`preview-${view.selectedVersion}`} ref={preview} src={view.media.cut} controls preload="metadata" onLoadedMetadata={() => { const beat = view.beats.find(b => b.id === selected); if (preview.current !== null && beat !== undefined) preview.current.currentTime = beat.out[0] }} onPlay={startVoice} onPause={stopVoice} onSeeked={follow} onRateChange={() => { if (voice.current !== null && preview.current !== null) voice.current.playbackRate = preview.current.playbackRate }} onTimeUpdate={() => { follow(); if (preview.current !== null && previewEnd.current !== null && preview.current.currentTime >= previewEnd.current) { preview.current.pause(); preview.current.currentTime = Math.max(0, previewEnd.current - 0.001); previewEnd.current = null } }} />
            {captionsOn && caption !== '' && <div className={css.caption}>{caption}</div>}
          </div>
          <audio key={`voice-${view.selectedVersion}`} ref={voice} src={view.media.voice} preload="auto" muted={!voiceOn} />
          <div className={css.toggles}>
            <Button size="sm" variant={voiceOn ? 'primary' : 'outline'} aria-pressed={voiceOn} onClick={() => { setVoiceOn(!voiceOn) }}>{t('voice')}</Button>
            <Button size="sm" variant={captionsOn ? 'primary' : 'outline'} aria-pressed={captionsOn} onClick={() => { setCaptionsOn(!captionsOn) }}>{t('captions')}</Button>
          </div>
          <small>{t('overlayHint')}</small>
        </figure>
        <figure><figcaption>{t('original')}</figcaption><video key={`source-${view.selectedVersion}`} ref={original} src={view.media.source} controls preload="metadata" onTimeUpdate={() => { if (original.current !== null && originalEnd.current !== null && original.current.currentTime >= originalEnd.current) { original.current.pause(); original.current.currentTime = Math.max(0, originalEnd.current - 0.001); originalEnd.current = null } }} /></figure>
      </div>
      <div className={css.actions}><a href={view.media.reference}>{t('reference')}</a><a href={view.media.sample}>{t('sample')}</a><a href={view.media.report}>{t('report')}</a><a href={view.media.edl}>{t('edl')}</a></div>
      <div className={css.sentences}>
        {view.beats.map(beat => <article className={css.beat} data-selected={selected === beat.id} key={beat.id}>
          <h3>{beat.id} · {beat.text}</h3><span>{beat.support} · {t('range', { start: beat.src[0].toFixed(2), end: beat.src[1].toFixed(2) })}</span>
          {beat.sync.length > 0 && <ul className={css.sync}>{beat.sync.map(item => <li key={item.word} data-must={item.must}>
            {t(item.delta > 0 ? 'sync.late' : 'sync.early', { word: item.word, delta: Math.abs(item.delta).toFixed(2) })}{item.must && <strong> · {t('sync.must')}</strong>}
          </li>)}</ul>}
          <dl><dt>{t('action')}</dt><dd>{beat.action}</dd><dt>{t('reason')}</dt><dd>{beat.reason}</dd>{beat.gap !== '' && <><dt>{t('gap')}</dt><dd className={css.notice}>{beat.gap}</dd></>}</dl>
          <div className={css.actions}>
            <Button size="sm" onClick={() => { setSelected(beat.id); play('preview', beat.out) }}>{t('play')}</Button>
            <Button size="sm" onClick={() => { setSelected(beat.id); play('source', beat.src) }}>{t('clip')}</Button>
            {beat.core !== null && <Button size="sm" onClick={() => { setSelected(beat.id); if (beat.core !== null) play('source', beat.core) }}>{t('core')}</Button>}
            <Button size="sm" onClick={() => { setSelected(beat.id); play('source', [Math.max(0, beat.src[0] - 1), beat.src[1] + 1]) }}>{t('context')}</Button>
            <Button size="sm" disabled={busy || sending || view.selectedVersion !== view.currentVersion} onClick={() => { chooseEdit(beat.id, null) }}>{t('modify')}</Button>
          </div>
          {edit === beat.id && <div className={css.form}>
            <div className={css.actions} role="group" aria-label={t('intent')}>
              {intents.map(value => <Button key={value} size="sm" variant={intent === value ? 'primary' : 'outline'} aria-pressed={intent === value} disabled={busy || sending} onClick={() => { setIntent(value); setCandidate(null); setDraftNotice(null) }}>{t(`intent.${value}`)}</Button>)}
            </div>
            {candidate !== null && <span>{t('selectedCandidate', { start: candidate[0], end: candidate[1] })}</span>}
            <textarea aria-label={t('edit')} placeholder={t('edit')} value={request} onChange={(event) =>{ setRequest(event.target.value) }} />
            <span>{t('draftHint')}</span>
            {draftNotice !== null && <span role="alert">{t(`draft.${draftNotice}`)}</span>}
            <div className={css.actions}><Button size="sm" disabled={sending || busy || view.selectedVersion !== view.currentVersion || (intent === null && candidate === null && request.trim() === '')} onClick={() => {
              const action = candidate !== null ? t('request.candidate', { start: candidate[0], end: candidate[1] }) : intent !== null ? t(`request.${intent}`) : ''
              const result = prefill(t('request.modify', { id, version: view.currentVersion, beat: beat.id, request: [action, request.trim()].filter(Boolean).join('\n') }))
              if (result !== 'filled') { setDraftNotice(result); return }
              setEdit(null); setRequest(''); setIntent(null); setCandidate(null); setDraftNotice(null); focusInput()
            }}>{t('submit')}</Button><Button size="sm" onClick={() =>{ setEdit(null); setDraftNotice(null) }}>{t('cancel')}</Button></div>
          </div>}
          {beat.alt.length > 0 && <details><summary>{t('alternatives')}</summary>{beat.alt.map(([start, end, reason], i) => <div className={css.actions} key={i}>
            <Button size="sm" onClick={() =>{ play('source', [start, end]) }}>{t('candidate', { start, end, reason })}</Button>
            <Button size="sm" disabled={busy || sending || view.selectedVersion !== view.currentVersion} onClick={() => { chooseEdit(beat.id, [start, end]) }}>{t('useCandidate')}</Button>
          </div>)}</details>}
        </article>)}
        <details><summary>{t('checks')}</summary>{view.checks.map((check, i) => <p key={i}>{check.level} · {check.check} {check.detail}</p>)}</details>
      </div>
    </>}
  </section>
}
