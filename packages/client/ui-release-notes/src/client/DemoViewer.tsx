/** One shared player for automatic announcements and explicit history replay. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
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
  initialPage?: number
  date?: string
}

/** Suspend offscreen playback without undoing an explicit pause. */
function observePlayback(element: HTMLVideoElement | null) {
  if (!element || typeof IntersectionObserver === 'undefined') return
  let visible = true
  let suspended = false
  function sync() {
    if (!element) return
    if (!visible || document.hidden) {
      if (!element.paused) {
        suspended = true
        element.pause()
      }
    } else if (suspended) {
      suspended = false
      void element.play().catch(() => { /* Manual play remains available. */ })
    }
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting)
    sync()
  })
  observer.observe(element)
  element.addEventListener('playing', sync)
  document.addEventListener('visibilitychange', sync)
  return () => {
    observer.disconnect()
    element.removeEventListener('playing', sync)
    document.removeEventListener('visibilitychange', sync)
  }
}

function Player({ page, label, t }: { page: DemoPage; label: string; t: Text }) {
  const video = useRef<HTMLVideoElement>(null)
  const bindVideo = useCallback((element: HTMLVideoElement | null) => {
    video.current = element
    const dispose = observePlayback(element)
    return () => {
      dispose?.()
      video.current = null
    }
  }, [])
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
  const expandView = useCallback(() => {
    resize(true)
  }, [resize])
  const collapseView = useCallback(() => {
    resize(false)
  }, [resize])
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
      media = <video className={css.media} ref={bindVideo} src={page.video} poster={page.poster}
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
          {!expanded && <Button size="sm" onClick={expandView}>{t('enlarge')}</Button>}
        </div>
      </div>
    )
  }
  return expanded ? (
    <Modal open title={label} closeLabel={t('close')} className={css.expanded} contentClassName={css.content} onClose={collapseView}>
      {player}
    </Modal>
  ) : player
}

/**
 * Keep the pager mounted and replace the media when the selected feature changes.
 * @param props - one version and callbacks for its owning surface.
 * @returns a non-modal card or modal viewer.
 */
export function DemoViewer({ demo, access, title, language, t, close, history, onLaunch, initialPage = 0, date }: ViewerProps) {
  const [index, select] = useState(initialPage)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const deckId = useId()
  const showAllButton = useRef<HTMLButtonElement>(null)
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
    if (next === index) return
    setAvailablePage(undefined)
    setError(false)
    select(next)
    if (showAll) {
      setShowAll(false)
      showAllButton.current?.focus({ preventScroll: true })
    }
  }, [index, showAll])
  const toggleShowAll = useCallback(() => {
    setShowAll(value => !value)
  }, [])
  const showPrevious = useCallback(() => {
    move((index - 1 + demo.pages.length) % demo.pages.length)
  }, [demo.pages.length, index, move])
  const showNext = useCallback(() => {
    move((index + 1) % demo.pages.length)
  }, [demo.pages.length, index, move])
  const launchCurrent = useCallback(() => {
    if (!action || pending.current) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError(false)
    void access.launch(action, request.signal).then(() => {
      if (request.signal.aborted) return
      pending.current = undefined
      setBusy(false)
      onLaunch()
    }, () => {
      if (request.signal.aborted) return
      pending.current = undefined
      setBusy(false)
      setError(true)
    })
  }, [access, action, onLaunch])
  const cardMode = demo.mode === 'card' && Boolean(history)
  const hasStack = cardMode && demo.pages.length > 1
  const stacked = hasStack && !showAll
  let deckClass = css.demoBody
  if (stacked) deckClass = css.deck
  if (showAll && hasStack) deckClass = css.deckAll
  const body = (
    <div className={css.demoBody}>
      <div id={deckId} className={deckClass}>
        {demo.pages.map((item, itemIndex) => {
          const rank = (itemIndex - index + demo.pages.length) % demo.pages.length
          if (!showAll && rank > (stacked ? 2 : 0)) return null
          const selected = itemIndex === index
          return <div key={item.id} className={cardMode ? css.demoCard : css.demoBody} data-rank={stacked ? rank : undefined}>
            {selected ? <Player key={item.id} page={item} label={heading} t={t} /> : (
              <button type="button" className={css.selectDemo} disabled={busy} tabIndex={0}
                aria-label={noteText(item.title, language)} onClick={() => { move(itemIndex) }}>
                <img className={css.media} src={item.poster} alt="" />
              </button>
            )}
            {selected && <div className={css.copy} aria-live="polite">
              <h3 className={css.headline}>{noteText(item.title, language)}</h3>
              {demo.mode !== 'card' && <p className={css.sentence}>{noteText(item.summary, language)}</p>}
            </div>}
          </div>
        })}
      </div>
      <div className={cardMode ? css.cardRail : css.demoBody}>
        <div className={css.toolbar}>
          {history && <Button size="sm" disabled={busy} onClick={history}>{t('all')}</Button>}
          {hasStack && <Button ref={showAllButton} size="sm" disabled={busy} aria-expanded={showAll}
            aria-controls={deckId} onClick={toggleShowAll}>
            {showAll ? t('collapseDemos') : t('allDemos', { count: demo.pages.length })}
          </Button>}
        </div>
        {demo.pages.length > 1 && (
          <div className={css.pager}>
            <Button size="sm" aria-label={t('previous')} disabled={busy} onClick={showPrevious} icon={<IconChevronLeftOutlineRegular />} />
            <span>{index + 1} / {demo.pages.length}</span>
            <Button size="sm" aria-label={t('next')} disabled={busy} onClick={showNext} icon={<IconChevronRightOutlineRegular />} />
          </div>
        )}
      </div>
      {error && <span role="alert">{t('launchFailed')}</span>}
      <div className={css.toolbar}>
        {action && availablePage === page && (
          <Button variant="primary" disabled={busy} aria-busy={busy} onClick={launchCurrent}>{t('tryNow')}</Button>
        )}
      </div>
    </div>
  )
  return demo.mode === 'card' && history ? (
    <aside className={css.card} aria-label={title} onKeyDown={(event) => {
      if (busy || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
      if (event.key === 'Escape' && showAll) {
        event.preventDefault()
        event.stopPropagation()
        setShowAll(false)
        showAllButton.current?.focus({ preventScroll: true })
        return
      }
      if (demo.pages.length > 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault()
        move((index + (event.key === 'ArrowRight' ? 1 : -1) + demo.pages.length) % demo.pages.length)
      }
    }}>
      <div className={css.cardHeader}>
        <div className={css.stamp}>
          {date && <span className={css.calendar} aria-hidden="true"><strong>{date.slice(8, 10)}</strong><span>{date.slice(5, 7)}<br />{date.slice(0, 4)}</span></span>}
          <span className={css.cardHeading}>{t('demoHeading')}</span>
        </div>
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
