/** One shared player for automatic announcements and explicit history replay. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconCloseOutlineRegular,
  IconPauseOutlineRegular, IconPlayOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DemoAccess, DemoPage, ReleaseDemo } from './demos.ts'
import type { ReleaseNoteKey } from './locales.ts'
import { noteText } from './notes.ts'
import css from './ReleaseNotes.module.css'

type Text = Translate<ReleaseNoteKey>

/** jsdom leaves `matchMedia` unimplemented. A missing implementation is no preference. */
function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch (error: unknown) {
    if (error instanceof TypeError) return false
    throw error
  }
}
type ViewerProps = {
  demo: ReleaseDemo
  access: DemoAccess
  title: string
  language: 'zh' | 'en'
  t: Text
  close: () => void
  history?: () => void
  onLaunch: () => void
}

function Player({ page, label, t }: { page: DemoPage; label: string; t: Text }) {
  const video = useRef<HTMLVideoElement>(null)
  const screen = useRef<HTMLButtonElement>(null)
  const retry = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const resume = useRef(0)
  const [expanded, expand] = useState(false)
  const [failed, fail] = useState(false)
  const [noPoster, hidePoster] = useState(false)
  const [autoplay, setAutoplay] = useState(() => !prefersReducedMotion())
  const animatedImage = page.video.endsWith('.gif')
  const [playing, setPlaying] = useState(animatedImage && autoplay)
  useEffect(() => {
    if (expanded || !restoreFocus.current) return
    restoreFocus.current = false
    const target = screen.current ?? retry.current
    target?.focus({ preventScroll: true })
  }, [expanded])
  const resize = useCallback((next: boolean) => {
    resume.current = video.current?.currentTime ?? 0
    restoreFocus.current = !next
    setAutoplay(playing)
    expand(next)
  }, [playing])
  const toggle = useCallback(() => {
    if (animatedImage) {
      setPlaying(value => !value)
      return
    }
    const element = video.current
    if (!element) return
    if (!element.paused) element.pause()
    else void element.play().catch((error: unknown) => {
      if (element !== video.current) return
      if (error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')) setPlaying(false)
      else fail(true)
    })
  }, [animatedImage, fail])
  const retryPlayback = useCallback(() => {
    resume.current = 0
    setPlaying(animatedImage)
    setAutoplay(true)
    fail(false)
  }, [animatedImage, fail])
  const expandMedia = useCallback(() => { resize(true) }, [resize])
  const collapseMedia = useCallback(() => { resize(false) }, [resize])
  let player: ReactNode
  if (failed) {
    player = (
      <div className={css.demoBody}>
        {!noPoster && <img src={page.poster} alt={label} className={css.media} onError={() => { hidePoster(true) }} />}
        <div className={css.toolbar}>
          <span role="status">{t('unavailable')}</span>
          <Button ref={retry} size="sm" variant="outline" onClick={retryPlayback}>{t('retry')}</Button>
        </div>
      </div>
    )
  } else {
    let media: ReactNode
    if (animatedImage) {
      media = <img className={css.media} src={playing ? page.video : page.poster} alt={label} onError={() => { fail(true) }} />
    } else {
      media = <video className={css.media} ref={video} src={page.video} poster={page.poster}
        autoPlay={autoplay} muted loop playsInline preload={autoplay ? 'auto' : 'none'}
        onLoadedMetadata={(event) => { if (resume.current > 0) event.currentTarget.currentTime = resume.current }}
        onPlaying={() => { setPlaying(true) }} onPause={() => { setPlaying(false) }} onError={() => { fail(true) }} />
    }
    player = (
      <div className={css.demoBody}>
        <button ref={screen} type="button" className={css.screen} aria-label={expanded ? t('close') : t('enlarge')} onClick={() => { resize(!expanded) }}>
          {media}
        </button>
        <div className={css.toolbar}>
          <Button size="sm" onClick={toggle} icon={playing ? <IconPauseOutlineRegular /> : <IconPlayOutlineRegular />}>
            {playing ? t('pause') : t('play')}
          </Button>
          {!expanded && <Button size="sm" onClick={expandMedia}>{t('enlarge')}</Button>}
        </div>
      </div>
    )
  }
  return expanded ? (
    <Modal open title={label} closeLabel={t('close')} className={css.expanded} contentClassName={css.content} onClose={collapseMedia}>
      {player}
    </Modal>
  ) : player
}

/**
 * Keep the pager mounted and replace the media when the selected feature changes.
 * @param props - one version and callbacks for its owning surface.
 * @returns a non-modal card or modal viewer.
 */
export function DemoViewer({ demo, access, title, language, t, close, history, onLaunch }: ViewerProps) {
  const [index, select] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const page = demo.pages[index] ?? demo.pages[0]
  const heading = noteText(page.title, language)
  const action = page.action
  const [availablePage, setAvailablePage] = useState<DemoPage>()
  useEffect(() => {
    if (!action) return
    let current = true
    void access.available(action).then((available) => {
      if (current) setAvailablePage(available ? page : undefined)
    }, () => {
      // A missing catalog only hides the action. The demo remains playable.
      if (current) setAvailablePage(undefined)
    })
    return () => { current = false }
  }, [access, action, page])
  const pending = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => { pending.current?.abort() }, [])
  const move = useCallback((next: number) => {
    setAvailablePage(undefined)
    setError(false)
    select(next)
  }, [])
  const movePrev = useCallback(() => { move(index - 1) }, [move, index])
  const moveNext = useCallback(() => { move(index + 1) }, [move, index])
  const tryNow = useCallback(() => {
    if (action === undefined || pending.current) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError(false)
    void access.launch(action, request.signal).then(() => {
      if (!request.signal.aborted) onLaunch()
    }, () => {
      if (request.signal.aborted) return
      pending.current = undefined
      setBusy(false)
      setError(true)
    })
  }, [access, action, onLaunch])
  const body = (
    <div className={css.demoBody}>
      <Player key={page.id} page={page} label={heading} t={t} />
      <div aria-live="polite" className={css.copy}>
        <h3 className={css.headline}>{heading}</h3>
        <p className={css.sentence}>{noteText(page.summary, language)}</p>
      </div>
      {demo.pages.length > 1 && (
        <div className={css.pager}>
          <Button size="sm" aria-label={t('previous')} disabled={busy || index === 0} onClick={movePrev}
            icon={<IconChevronLeftOutlineRegular />} />
          <span>{index + 1} / {demo.pages.length}</span>
          <Button size="sm" aria-label={t('next')} disabled={busy || index === demo.pages.length - 1} onClick={moveNext}
            icon={<IconChevronRightOutlineRegular />} />
        </div>
      )}
      {error && <span role="alert">{t('launchFailed')}</span>}
      <div className={css.toolbar}>
        {history && <Button size="sm" disabled={busy} onClick={history}>{t('all')}</Button>}
        {action && availablePage === page && (
          <Button variant="primary" disabled={busy} aria-busy={busy} onClick={tryNow}>{t('tryNow')}</Button>
        )}
      </div>
    </div>
  )
  return demo.mode === 'card' && history ? (
    <aside className={css.card} aria-label={title} onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.repeat && !event.nativeEvent.isComposing
        && event.target instanceof Node && event.currentTarget.contains(event.target)) {
        event.preventDefault()
        close()
      }
    }}>
      <div className={css.toolbar}>
        <span className={css.date}>{title}</span>
        <Button size="sm" aria-label={t('close')} onClick={close} icon={<IconCloseOutlineRegular />} />
      </div>
      {body}
    </aside>
  ) : (
    <Modal open title={title} closeLabel={t('close')} onClose={close} className={css.demoDialog} contentClassName={css.content}>
      {body}
    </Modal>
  )
}
