/** A paused video frame with a direct play target and an inline retry state. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconPlayOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './video-preview.module.css'

/** Load a preview near the viewport and reveal native controls when playback starts.
 * @param props - same-origin video URL, player size, and accessible labels.
 * @returns the inline player or retry state within the same media area.
 */
export function VideoPreview({ src, className, name, play, unavailable, retry, compactFailure = false }: {
  readonly src: string
  readonly className: string | undefined
  readonly name: string
  readonly play: string
  readonly unavailable: string
  readonly retry: string
  readonly compactFailure?: boolean
}) {
  const frame = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [nearby, setNearby] = useState(false)
  const [started, setStarted] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (frame.current === null) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting !== true) return
      setNearby(true)
      observer.disconnect()
    }, { rootMargin: '120px' })
    observer.observe(frame.current)
    return () => { observer.disconnect() }
  }, [])

  useEffect(() => {
    if (started && !failed) video.current?.focus()
  }, [started, failed])

  const start = (): void => {
    const player = video.current
    if (player === null) return
    setStarted(true)
    void player.play().catch((error: unknown) => {
      if (video.current !== player) return
      if (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return
      setFailed(true)
    })
  }

  const initVideo = useCallback((): void => {
    frame.current?.focus()
    setStarted(false)
    setFailed(false)
  }, [])

  const videoTabIndex = started ? 0 : -1

  return <div ref={frame} className={`${css.preview} ${className ?? ''}`} data-video-remake-preview
    data-compact-failure={failed && compactFailure || undefined} tabIndex={-1}>
    {failed ? <div className={css.error}>
      <p role="status">{unavailable}</p>
      <Button size="sm" variant="outline" onClick={initVideo}>{retry}</Button>
    </div> : <>
      {nearby && <video ref={video} className={css.video} src={src} aria-label={name}
        aria-hidden={!started} controls={started} controlsList="nodownload" playsInline preload="auto" tabIndex={videoTabIndex}
        onError={() => { setFailed(true) }} />}
      {nearby && !started && <button type="button" className={css.play} aria-label={play} onClick={start}>
        <span><IconPlayOutlineRegular size={24} aria-hidden /></span>
      </button>}
    </>}
  </div>
}
