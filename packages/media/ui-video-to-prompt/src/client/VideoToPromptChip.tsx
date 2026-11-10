import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconLinkOutlineRegular, IconPaperclipOutlineRegular, IconVideoPromptOutlineRegular, Menu, ModeChip,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerToolChipInjected, PickedAttachments } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { VIDEO_TO_PROMPT_TOOL_ID } from './constants.ts'
import type { VideoToPromptKey } from './locales.ts'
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
 * The reverse-engineering viewpoints the tool's `view` argument accepts, in menu
 * order. The ids are the tool's own English enum values, so matching stays on
 * them and never on localized text.
 */
const VIEWS = ['commerce', 'showcase', 'narrative', 'tutorial'] as const

/** One viewpoint the user can ask for. */
type ViewChoice = typeof VIEWS[number]

/** Menu row id of the "no viewpoint" row, which is not a `view` value. */
const VIEW_GENERAL = 'general'

/** Literal label key per viewpoint, so no locale key is composed at runtime. */
const VIEW_LABEL_KEYS = {
  commerce: 'view.commerce',
  showcase: 'view.showcase',
  narrative: 'view.narrative',
  tutorial: 'view.tutorial',
} satisfies Record<ViewChoice, VideoToPromptKey>

/** Literal request-sentence key per viewpoint. */
const VIEW_SENTENCE_KEYS = {
  commerce: 'view.sentence.commerce',
  showcase: 'view.sentence.showcase',
  narrative: 'view.sentence.narrative',
  tutorial: 'view.sentence.tutorial',
} satisfies Record<ViewChoice, VideoToPromptKey>

/**
 * Prepare one video-reverse request. The tool reads either a public link or an
 * attached file, and which one the user has is known only to them — so taking
 * the chip opens a two-row source menu instead of guessing. Picking the file
 * row opens the composer's own picker inside that click (the gesture the
 * dialog needs); picking the link row swaps the menu for a paste field, which
 * is what keeps a share link from being interrupted by a file dialog nobody
 * asked for. A second menu names the kind of video, whose sentence is appended
 * to the drafted request so the model can pass the tool's `view` argument; the
 * draft is the chip's only channel to the model, so no structured side path
 * carries the choice. Exiting takes back the request the chip drafted, unless
 * the user has changed it, and the video(s) this chip's own pick attached.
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
  const [viewOpen, setViewOpen] = useState(false)
  const [view, setView] = useState<ViewChoice | null>(null)
  // The source-derived request text without any viewpoint sentence, so picking
  // a viewpoint recomposes the draft instead of appending to it a second time.
  const [sourceDraft, setSourceDraft] = useState<string | null>(null)
  // The exact request this chip last wrote (file or link copy, the link one
  // carrying its URL), so exit can tell it apart from text the user typed.
  const [prefill, setPrefill] = useState<string | null>(null)
  // Select the comparison, not the draft, so typing does not re-render the chip.
  const draftIsPrefill = useInput(state => prefill !== null && state.draft === prefill)
  // Attachments this chip's own picks added; anything attached another way is
  // not ours to remove.
  const picked = useRef<PickedAttachments[]>([])

  const close = (): void => {
    setOpen(false)
    setLinkDraft(null)
  }

  /** Replace the draft with this chip's request and remember it for exit. */
  const writeDraft = (text: string): void => {
    setPrefill(text)
    inputActions.setDraft(text)
  }

  /**
   * Write the request the chip means now: the chosen source's text plus the
   * chosen viewpoint's sentence.
   * @param text - the source-derived request text.
   * @param chosen - the viewpoint to append, or null for the general analysis.
   */
  const writeRequest = (text: string, chosen: ViewChoice | null): void => {
    writeDraft(chosen === null ? text : `${text}\n${t(VIEW_SENTENCE_KEYS[chosen])}`)
  }

  const chooseFile = (): void => {
    // A picked video is a non-image draft: the composer uploads it on pick and
    // the LLM layer resolves the durable ref to an execution-world path, which
    // is what the model passes as `videoPath`.
    setSource(SOURCE_FILE)
    const text = t('chip.draft.file')
    setSourceDraft(text)
    writeRequest(text, view)
    close()
    pickAttachments((batch) => { picked.current.push(batch) })
  }

  const chooseLink = (): void => {
    const url = extractShareUrl(linkDraft ?? '')
    if (url === '') return
    setSource(SOURCE_LINK)
    const text = t('chip.draft.link', { url })
    setSourceDraft(text)
    writeRequest(text, view)
    close()
  }

  const chooseView = (id: string): void => {
    const chosen = VIEWS.find(candidate => candidate === id) ?? null
    setView(chosen)
    setViewOpen(false)
    // With no source chosen there is no request to recompose yet, and the
    // source pick that follows composes from this choice. An edited draft is
    // the user's, so recomposing it would throw their words away; the choice
    // then waits for the next source pick all the same.
    if (sourceDraft !== null && draftIsPrefill) writeRequest(sourceDraft, chosen)
  }

  const activate = useCallback((): void => {
    // A fresh entry owns only what it picks from here on: an earlier visit
    // that ended some other way (another tool took the row) handed its
    // attachments to the user.
    picked.current = []
    setFocus(VIDEO_TO_PROMPT_TOOL_ID)
    setOpen(true)
  }, [pickAttachments, setFocus])
  useEffect(() => registerActivation(activate), [activate, registerActivation])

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

  const sourceLabel = source === SOURCE_LINK
    ? t('source.chosen.link')
    : source === SOURCE_FILE ? t('source.chosen.file') : t('source.label')

  const viewRows: MenuEntry[] = [
    { id: VIEW_GENERAL, label: t('view.general') },
    ...VIEWS.map(id => ({ id, label: t(VIEW_LABEL_KEYS[id]) })),
  ]
  const viewLabel = view === null ? t('view.label') : t(VIEW_LABEL_KEYS[view])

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
              else {
                // One menu at a time: both anchor to the same chip and both
                // portal above it, so opening one hides the other.
                setViewOpen(false)
                setOpen(true)
              }
            }}
          >
            {sourceLabel}
          </ModeChip.Segment>
        )}
      />
      <Menu
        open={viewOpen}
        portal
        side="top"
        compact
        items={viewRows}
        selectedId={view ?? VIEW_GENERAL}
        onSelect={chooseView}
        onClose={() => { setViewOpen(false) }}
        anchor={(
          <ModeChip.Segment
            kind="target"
            label={t('view.aria')}
            expanded={viewOpen}
            onClick={() => {
              if (viewOpen) setViewOpen(false)
              else {
                close()
                setViewOpen(true)
              }
            }}
          >
            {viewLabel}
          </ModeChip.Segment>
        )}
      />
      <ModeChip.Exit
        label={t('chip.close.aria')}
        onClick={() => {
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
          setViewOpen(false)
          setView(null)
          setSourceDraft(null)
          setFocus(null)
        }}
      />
    </ModeChip>
  )
}
