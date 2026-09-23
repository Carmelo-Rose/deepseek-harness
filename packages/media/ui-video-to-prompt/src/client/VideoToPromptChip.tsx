import { useState } from 'react'
import {
  IconLinkOutline16, IconPaperclipOutline16, IconVideoPromptOutline16, Menu, ModeChip,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { VIDEO_TO_PROMPT_TOOL_ID } from './constants.ts'
import { extractShareUrl } from './share-link.ts'
import css from './VideoToPromptChip.module.css'

/** Injected callbacks and sources used by the video-to-prompt composer chip. */
export interface VideoToPromptChipInjected {
  /** Take or release composer tool focus for this entry. */
  setFocus: (id: string | null) => void
  hooks: {
    /** The entry id holding composer tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
    /** Every registered composer tool in row order, for the mode switcher. */
    toolRoster: ObservableSnapshot<readonly ComposerTool[]>
  }
}

/** Video-to-prompt chip props. */
export type VideoToPromptChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<VideoToPromptChipInjected>
  & PropsLocale<'videoToPrompt'>

/** Which intake the user picked for this request. */
type VideoSource = 'link' | 'file'

/** Menu row ids; they double as the {@link VideoSource} tokens. */
const SOURCE_LINK = 'link'
const SOURCE_FILE = 'file'

/**
 * Prepare one video-reverse request. The tool reads either a public link or an
 * attached file, and which one the user has is known only to them — so taking
 * the chip opens a two-row source menu instead of guessing. Picking the file
 * row opens the composer's own picker inside that click (the gesture the
 * dialog needs); picking the link row swaps the menu for a paste field, which
 * is what keeps a share link from being interrupted by a file dialog nobody
 * asked for.
 */
export function VideoToPromptChip({
  inputActions, pickAttachments, useToolFocus, setFocus, t,
}: VideoToPromptChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === VIDEO_TO_PROMPT_TOOL_ID
  const [open, setOpen] = useState(false)
  // Non-null while the link field has replaced the two source rows.
  const [linkDraft, setLinkDraft] = useState<string | null>(null)
  const [source, setSource] = useState<VideoSource | null>(null)

  const close = (): void => {
    setOpen(false)
    setLinkDraft(null)
  }

  const chooseFile = (): void => {
    // A picked video is a non-image draft: the composer uploads it on pick and
    // the LLM layer resolves the durable ref to an execution-world path, which
    // is what the model passes as `videoPath`.
    setSource(SOURCE_FILE)
    inputActions.setDraft(t('chip.draft.file'))
    close()
    pickAttachments()
  }

  const chooseLink = (): void => {
    const url = extractShareUrl(linkDraft ?? '')
    if (url === '') return
    setSource(SOURCE_LINK)
    inputActions.setDraft(t('chip.draft.link', { url }))
    close()
  }

  const activate = (): void => {
    setFocus(VIDEO_TO_PROMPT_TOOL_ID)
    setOpen(true)
  }

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
  if (focusedId !== null && !active) return null

  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('chip.open.aria')}
          icon={<IconVideoPromptOutline16 size={14} />}
          onClick={activate}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  const rows: MenuEntry[] = linkDraft === null
    ? [
      { id: SOURCE_LINK, label: t('source.link'), icon: <IconLinkOutline16 /> },
      { id: SOURCE_FILE, label: t('source.file'), icon: <IconPaperclipOutline16 /> },
    ]
    : [{
      id: SOURCE_LINK,
      label: t('source.link.confirm'),
      icon: <IconLinkOutline16 />,
      disabled: extractShareUrl(linkDraft) === '',
    }]

  const sourceLabel = source === SOURCE_LINK
    ? t('source.chosen.link')
    : source === SOURCE_FILE ? t('source.chosen.file') : t('source.label')

  return (
    <ModeChip focused>
      <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconVideoPromptOutline16 size={14} />}>
        {t('chip.label')}
      </ModeChip.Segment>
      <Menu
        open={open}
        portal
        side="top"
        compact
        items={rows}
        selectedId={source ?? undefined}
        header={linkDraft === null ? undefined : (
          <input
            className={css.link}
            type="url"
            value={linkDraft}
            placeholder={t('source.link.placeholder')}
            aria-label={t('source.link.aria')}
            autoComplete="off"
            autoFocus
            onChange={(event) => { setLinkDraft(event.target.value) }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              chooseLink()
            }}
          />
        )}
        onSelect={(id) => {
          if (id === SOURCE_FILE) chooseFile()
          // The first click on the link row opens the field; the second one,
          // now that the row reads "use this link", commits what was pasted.
          else if (linkDraft === null) setLinkDraft('')
          else chooseLink()
        }}
        onClose={close}
        anchor={(
          <ModeChip.Segment
            kind="target"
            label={t('source.aria')}
            expanded={open}
            onClick={() => {
              if (open) close()
              else setOpen(true)
            }}
          >
            {sourceLabel}
          </ModeChip.Segment>
        )}
      />
      <ModeChip.Exit
        label={t('chip.close.aria')}
        onClick={() => {
          close()
          setSource(null)
          setFocus(null)
        }}
      />
    </ModeChip>
  )
}
