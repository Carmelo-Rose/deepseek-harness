/** Native dual-player review of a task's published sentence ranges and history. */
import { useEffect, useRef, useState } from 'react'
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
  const [selected, setSelected] = useState(1)
  const [edit, setEdit] = useState<number | null>(null)
  const [request, setRequest] = useState('')
  const [intent, setIntent] = useState<Intent | null>(null)
  const [candidate, setCandidate] = useState<readonly [number, number] | null>(null)
  const [draftNotice, setDraftNotice] = useState<Exclude<PrefillResult, 'filled'> | null>(null)
  const [failed, setFailed] = useState(false)
  const [sending, setSending] = useState(false)
  const preview = useRef<HTMLVideoElement>(null)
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
    setEdit(null); setRequest(''); setIntent(null); setCandidate(null); setDraftNotice(null)
  }, [view])
  useEffect(() => {
    if (version !== undefined && view?.currentVersion === version) setVersion(undefined)
  }, [version, view?.currentVersion])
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
    setSelected(beatId); setEdit(beatId); setRequest(''); setIntent(null); setCandidate(range); setDraftNotice(null)
  }
  if (view === null) return <div className={css.empty} role="status">{failed ? t('failed') : <StateDot state="ongoing" />}</div>
  return <section className={css.panel} aria-label={t('review')}>
    <div className={css.header}>
      <div className={css.actions}>
        <span>{view.sourceName}</span><span role="status">{stages.has(view.stage) ? t(`stage.${view.stage}` as ScriptCutKey) : view.stage}</span>
        {busy && <Button size="sm" disabled={sending} onClick={() => { void emit(t('request.stop', { id }), true) }}>{t('stop')}</Button>}
        {['failed', 'stopped', 'interrupted'].includes(view.stage) && <Button size="sm" disabled={sending} onClick={() => { void emit(t('request.retry', { id })) }}>{t('retry')}</Button>}
      </div>
      {failed && <div className={css.notice} role="alert">{t('failed')}</div>}
      {view.error !== '' && <details><summary>{t('failureDetails')}</summary><pre className={css.notice}>{view.error}</pre></details>}
      <label className={css.actions}>{t('version')}<select value={version ?? ''} onChange={(event) =>{  setVersion(event.target.value === '' ? undefined : Number(event.target.value)) }}><option value="">{t('current')} · {view.currentVersion}</option>{view.versions.map(v => <option key={v.version} value={v.version}>{v.version} · {v.createdAt}</option>)}</select></label>
      {version !== undefined && version !== view.currentVersion && <Button size="sm" disabled={busy || sending} onClick={() => { void emit(t('request.restore', { id, base: view.currentVersion, version })) }}>{t('restore')}</Button>}
    </div>
    {view.selectedVersion === 0 ? <p>{t('empty')}</p> : <>
      <div className={css.players}>
        <figure><figcaption>{t('preview')}</figcaption><video key={`preview-${view.selectedVersion}`} ref={preview} src={view.media.preview} controls preload="metadata" onLoadedMetadata={() => { const beat = view.beats.find(b => b.id === selected); if (preview.current !== null && beat !== undefined) preview.current.currentTime = beat.out[0] }} onTimeUpdate={() => { if (preview.current !== null && previewEnd.current !== null && preview.current.currentTime >= previewEnd.current) { preview.current.pause(); preview.current.currentTime = Math.max(0, previewEnd.current - 0.001); previewEnd.current = null } }} /></figure>
        <figure><figcaption>{t('original')}</figcaption><video key={`source-${view.selectedVersion}`} ref={original} src={view.media.source} controls preload="metadata" onTimeUpdate={() => { if (original.current !== null && originalEnd.current !== null && original.current.currentTime >= originalEnd.current) { original.current.pause(); original.current.currentTime = Math.max(0, originalEnd.current - 0.001); originalEnd.current = null } }} /></figure>
      </div>
      <div className={css.actions}><a href={view.media.reference}>{t('reference')}</a><a href={view.media.report}>{t('report')}</a><a href={view.media.edl}>{t('edl')}</a></div>
      <div className={css.sentences}>
        {view.beats.map(beat => <article className={css.beat} data-selected={selected === beat.id} key={beat.id}>
          <h3>{beat.id} · {beat.text}</h3><span>{beat.support} · {t('range', { start: beat.src[0].toFixed(2), end: beat.src[1].toFixed(2) })}</span>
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
              {intents.map(value => <Button key={value} size="sm" aria-pressed={intent === value} disabled={busy || sending} onClick={() => { setIntent(value); setCandidate(null); setDraftNotice(null) }}>{t(`intent.${value}`)}</Button>)}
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
