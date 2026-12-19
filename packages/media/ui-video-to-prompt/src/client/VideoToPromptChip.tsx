import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconLinkOutlineRegular, IconPaperclipOutlineRegular, IconVideoPromptOutlineRegular, Menu, ModeChip,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComposerToolChipInjected, PickedAttachments } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { VIDEO_TO_PROMPT_TOOL_ID } from './constants.ts'
import { extractShareUrl } from './share-link.ts'
import css from './VideoToPromptChip.module.css'

/** Video-to-prompt chip props. */
export type VideoToPromptChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<ComposerToolChipInjected>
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
 * asked for. Exiting takes back the request the chip drafted, unless the
 * user has changed it, and the video(s) this chip's own pick attached.
 */
export function VideoToPromptChip({
  inputActions, useInput, pickAttachments, useToolFocus, setFocus, registerActivation, t,
}: VideoToPromptChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === VIDEO_TO_PROMPT_TOOL_ID
  const [open, setOpen] = useState(false)
  // Non-null while the link field has replaced the two source rows.
  const [linkDraft, setLinkDraft] = useState<string | null>(null)
  const [source, setSource] = useState<VideoSource | null>(null)
  // The exact request this chip last wrote (file or link copy, the link one
  // carrying its URL), so exit can tell it apart from text the user typed.
  const [prefill, setPrefill] = useState<string | null>(null)
  // Select the comparison, not the draft, so typing does not re-render the chip.
  const draftIsPrefill = useInput(state => prefill !== null && state.draft === prefill)
  // Attachments this chip's own picks added; anything attached another way is
  // not ours to remove.
  const picked = useRef<PickedAttachments[]>([])

  const close = useCallback((): void => {
    setOpen(false)
    setLinkDraft(null)
  }, [])

  /** Replace the draft with this chip's request and remember it for exit. */
  const writeDraft = useCallback((text: string): void => {
    setPrefill(text)
    inputActions.setDraft(text)
  }, [inputActions])

  const chooseFile = useCallback((): void => {
    // A picked video is a non-image draft: the composer uploads it on pick and
    // the LLM layer resolves the durable ref to an execution-world path, which
    // is what the model passes as `videoPath`.
    setSource(SOURCE_FILE)
    writeDraft(t('chip.draft.file'))
    close()
    pickAttachments((batch) => { picked.current.push(batch) })
  }, [close, pickAttachments, t, writeDraft])

  const chooseLink = useCallback((): void => {
    const url = extractShareUrl(linkDraft ?? '')
    if (url === '') return
    setSource(SOURCE_LINK)
    writeDraft(t('chip.draft.link', { url }))
    close()
  }, [close, linkDraft, t, writeDraft])

  const activate = useCallback((): void => {
    // A fresh entry owns only what it picks from here on: an earlier visit
    // that ended some other way (another tool took the row) handed its
    // attachments to the user.
    picked.current = []
    setFocus(VIDEO_TO_PROMPT_TOOL_ID)
    setOpen(true)
  }, [pickAttachments, setFocus])
  useEffect(() => registerActivation(activate), [activate, registerActivation])

  const selectSource = useCallback((id: string): void => {
    if (id === SOURCE_FILE) chooseFile()
    // The first click on the link row opens the field; the second one,
    // now that the row reads "use this link", commits what was pasted.
    else if (linkDraft === null) setLinkDraft('')
    else chooseLink()
  }, [chooseFile, chooseLink, linkDraft])

  const toggleMenu = useCallback((): void => {
    if (open) close()
    else setOpen(true)
  }, [close, open])

  const exit = useCallback((): void => {
    // Only an untouched request is taken back: edited text is the
    // user's. The draft write mirrors into the persisted Conversation
    // draft, so a refresh does not restore the abandoned request.
    if (draftIsPrefill) inputActions.setDraft('')
    // The picked video belongs to the abandoned request too: leaving it
    // would keep Send enabled for a video with no prompt.
    for (const batch of picked.current) batch.remove()
    picked.current = []
    close()
    setSource(null)
    setPrefill(null)
    setFocus(null)
  }, [close, draftIsPrefill, inputActions, setFocus])

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
  if (focusedId !== null && !active) return null

  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('chip.open.aria')}
          icon={<IconVideoPromptOutlineRegular size={14} />}
          onClick={activate}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  const rows: MenuEntry[] = linkDraft === null
    ? [
      { id: SOURCE_LINK, label: t('source.link'), icon: <IconLinkOutlineRegular /> },
      { id: SOURCE_FILE, label: t('source.file'), icon: <IconPaperclipOutlineRegular /> },
    ]
    : [{
      id: SOURCE_LINK,
      label: t('source.link.confirm'),
      icon: <IconLinkOutlineRegular />,
      disabled: extractShareUrl(linkDraft) === '',
    }]

  let sourceLabel: string
  if (source === SOURCE_LINK) sourceLabel = t('source.chosen.link')
  else if (source === SOURCE_FILE) sourceLabel = t('source.chosen.file')
  else sourceLabel = t('source.label')

  return (
    <ModeChip focused>
      <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconVideoPromptOutlineRegular size={14} />}>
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
        onSelect={selectSource}
        onClose={close}
        anchor={(
          <ModeChip.Segment
            kind="target"
            label={t('source.aria')}
            expanded={open}
            onClick={toggleMenu}
          >
            {sourceLabel}
          </ModeChip.Segment>
        )}
      />
      <ModeChip.Exit
        label={t('chip.close.aria')}
        onClick={exit}
      />
    </ModeChip>
  )
}
