import { useEffect, useRef, useState } from 'react'
import {
  IconCheckOutline16, IconChevronDownOutline14, IconChevronUpOutline14, IconCopyOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ReactNode } from 'react'
import css from './GenerateImageRow.module.css'

/** Write `text` to the clipboard; falls back to a short-lived textarea select. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Restricted embeds / non-secure origins reject clipboard.writeText.
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.left = '-9999px'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

/**
 * Prompt-titled batch chrome: first-line title, expand/collapse for the full
 * prompt, and one-click copy. Status and trailing controls stay on the right.
 */
export function BatchPromptHeader({
  prompt, fallbackTitle, status, icon, trailing, t,
}: {
  /** Full generation prompt for this batch. */
  prompt: string
  /** Title when the prompt is empty. */
  fallbackTitle: string
  /** Right-side status reading. */
  status?: string
  /** Leading state icon. */
  icon: ReactNode
  /** Optional trailing control (stop / inspect). */
  trailing?: ReactNode
  t: TranslateNS<'image2'>
}) {
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const title = prompt.split('\n')[0] || fallbackTitle
  const copyable = prompt !== ''

  useEffect(() => () => {
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current)
  }, [])

  const copyPrompt = async (): Promise<void> => {
    if (!copyable) return
    const ok = await writeClipboard(prompt)
    if (!ok) return
    setCopied(true)
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => { setCopied(false) }, 1500)
  }

  return (
    <>
      <div className={css.row}>
        <span className={css.icon}>{icon}</span>
        <span className={css.title} title={title}>{title}</span>
        <span className={css.batchChrome}>
          <button
            type="button"
            className={css.batchChromeButton}
            aria-expanded={expanded}
            aria-label={expanded ? t('batch.collapse') : t('batch.expand')}
            title={expanded ? t('batch.collapse') : t('batch.expand')}
            onClick={() => { setExpanded(value => !value) }}
          >
            {expanded ? <IconChevronUpOutline14 /> : <IconChevronDownOutline14 />}
          </button>
          <button
            type="button"
            className={css.batchChromeButton}
            data-copied={copied || undefined}
            data-image2-copy={copied ? 'done' : 'idle'}
            disabled={!copyable}
            aria-label={copied ? t('batch.copied') : t('batch.copy')}
            title={copied ? t('batch.copied') : t('batch.copy')}
            onClick={() => { void copyPrompt() }}
          >
            {copied ? <IconCheckOutline16 size={14} /> : <IconCopyOutline16 size={14} />}
          </button>
        </span>
        {status !== undefined && status !== '' && <span className={css.status} role="status">{status}</span>}
        {trailing}
      </div>
      {expanded && copyable && <p className={css.promptFull}>{prompt}</p>}
    </>
  )
}
