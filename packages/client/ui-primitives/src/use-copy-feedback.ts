import { useCallback, useEffect, useRef, useState } from 'react'
import { writeClipboard } from './clipboard.ts'

/** How long the `copied` flag stays true after a successful write, in ms. */
const COPIED_FEEDBACK_MS = 1000

/** The copy-feedback hook's return: the transient flag and the copy handler. */
export interface CopyFeedback {
  /** True for the configured feedback duration after a successful write. */
  copied: boolean
  /** Copy the hook's text; no-op while writing or showing success, silent on a refused write. */
  onCopy: () => void
}

/**
 * Copy `text` with timed success feedback and suppress repeated writes while
 * one is pending or the success state is visible.
 * @param text - the text to write on copy.
 * @param durationMs - how long successful feedback remains visible.
 * @returns the `copied` flag and the `onCopy` handler.
 */
export function useCopyFeedback(text: string, durationMs = COPIED_FEEDBACK_MS): CopyFeedback {
  const [copied, setCopied] = useState(false)
  const copyPending = useRef(false)
  const copyTimer = useRef<number | null>(null)
  const copyEpoch = useRef(0)

  useEffect(() => () => {
    copyEpoch.current += 1
    copyPending.current = false
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
  }, [])

  const onCopy = useCallback(() => {
    if (copied || copyPending.current) return
    const epoch = copyEpoch.current
    copyPending.current = true
    void writeClipboard(text).then((ok) => {
      if (epoch !== copyEpoch.current) return
      copyPending.current = false
      if (!ok) return
      setCopied(true)
      copyTimer.current = window.setTimeout(() => {
        copyTimer.current = null
        setCopied(false)
      }, durationMs)
    })
  }, [copied, durationMs, text])
  return { copied, onCopy }
}
