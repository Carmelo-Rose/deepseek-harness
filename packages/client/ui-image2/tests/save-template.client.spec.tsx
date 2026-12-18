// @vitest-environment jsdom
/** Naming one prompt and keeping it as an inspiration template. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { responsiveHooks, themeHooks, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InputActions, InputState, TokenSpan } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Image2HistoryItem, Image2JobId, Image2SavedTemplateId } from '@deepseek-ai/dsh-image2-mode/types'
import {
  image2SuggestedTitle, SaveTemplateDialog,
} from '../src/client/SaveTemplateDialog.tsx'
import { createImage2SavedTemplatesStore } from '../src/client/saved-templates.ts'
import { Image2Dock, type Image2DockProps } from '../src/client/Image2Dock.tsx'
import { Image2HistoryDialog, type Image2HistoryVerbs } from '../src/client/Image2History.tsx'
import { Image2JobNode, type Image2JobNodeProps } from '../src/client/Image2JobNode.tsx'
import { Image2TemplateSaveToast, type Image2TemplateSaveToastProps } from '../src/client/Image2TemplateSaveToast.tsx'
import { Image2TemplatesDialog, Image2TemplateTrack, type Image2TemplateVerbs } from '../src/client/Image2Templates.tsx'
import templateCss from '../src/client/Image2Templates.module.css'
import { en, zh } from '../src/client/locales.ts'
import { createImage2Store } from '../src/client/stores.ts'
import { image2TemplateCards } from '../src/client/template-cards.ts'
import {
  createImage2TemplateSaveNotice, IMAGE2_TEMPLATE_REVEAL_PENDING_MS, type Image2TemplateSaveNoticeSource,
} from '../src/client/template-save-notice.ts'

const t = makeTranslate(zh)

afterEach(cleanup)

const thumbnail: ImageAttachmentRef = {
  attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 64,
  height: 64,
}

const SID = 's1' as SessionId

const INPUT_STATE: InputState = {
  draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
}

/** Framework seat the job card never reads; a case that starts reading it fails loudly. */
const unused = (): never => {
  throw new Error('framework seat unused by the job card')
}

/** Framework seats of a session-scope Chat Node, as `split-flow.client.spec.tsx` builds them. */
const jobStandard: StandardPropsOf<'conversation.chat.node'> = {
  ...responsiveHooks(), ...themeHooks(),
  sessionId: SID,
  useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(SID))),
  useContextMenu: contextMenuHook(),
  useProjection: () => undefined,
  useConversation: unused,
  useInput: bindSnapshotSelector(createSnapshotStore(INPUT_STATE)),
  inputActions: {
    captureInsertion: (): TokenSpan => ({ start: 0, end: 0, draftRev: 0 }),
    insertText: () => false,
    insertQuote: () => false,
    setDraft: () => undefined,
    persistDraft: () => undefined,
    addAttachments: () => true,
    removeAttachment: () => undefined,
    pruneAttachments: () => undefined,
    submit: () => undefined,
  } satisfies InputActions,
  useChat: unused,
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  usePanelInfo: unused,
  useTrajectory: unused,
  useWorkspaces: unused,
  useResource: unused,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
  useRemoteAccess: () => true,
}

describe('image2SuggestedTitle', () => {
  it('takes the first non-empty line, cut to the stored maximum', () => {
    expect(image2SuggestedTitle('\n\n  夜间直闪  \n更多描述')).toBe('夜间直闪')
    expect(image2SuggestedTitle('x'.repeat(60))).toHaveLength(40)
    expect(image2SuggestedTitle('   ')).toBe('')
  })
})

describe('SaveTemplateDialog', () => {
  it('suggests a title, shows the picture, and saves on Enter', async () => {
    const loadImage = vi.fn(async () => 'blob:preview')
    const onSave = vi.fn(async () => undefined)
    const onClose = vi.fn()
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '夜间直闪\n第二行', thumbnail }}
        loadImage={loadImage}
        onSave={onSave}
        onClose={onClose}
        t={t}
      />,
    )
    const name = screen.getByLabelText('模板名称') as HTMLInputElement
    expect(name.value).toBe('夜间直闪')
    expect(screen.queryByText('把这次的提示词和参数存成模板，之后一键复用。')).toBeNull()
    expect(screen.queryByText('夜间直闪\n第二行')).toBeNull()
    await waitFor(() => { expect(loadImage).toHaveBeenCalledWith(thumbnail, 'display') })
    fireEvent.keyDown(name, { key: 'Enter' })
    await waitFor(() => { expect(onSave).toHaveBeenCalledWith('夜间直闪') })
    await waitFor(() => { expect(onClose).toHaveBeenCalled() })
  })

  it('refuses to save a blank name and keeps the reason a rejected save gave', async () => {
    const onSave = vi.fn(async () => { throw new Error('template title') })
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词' }}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={onSave}
        onClose={vi.fn()}
        t={t}
      />,
    )
    const name = screen.getByLabelText('模板名称')
    fireEvent.change(name, { target: { value: '  ' } })
    expect(screen.getByRole('button', { name: '保存' }).hasAttribute('disabled')).toBe(true)
    fireEvent.keyDown(name, { key: 'Enter' })
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(name, { target: { value: '模板' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('template title') })
    // The dialog stays open on a refusal, carrying the name the reader typed.
    expect(screen.getByLabelText<HTMLInputElement>('模板名称').value).toBe('模板')
  })

  it('keeps the card savable when its picture cannot be read', async () => {
    const loadImage = vi.fn(async () => { throw new Error('gone') })
    const onSave = vi.fn(async () => undefined)
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词', thumbnail }}
        loadImage={loadImage}
        onSave={onSave}
        onClose={vi.fn()}
        t={t}
      />,
    )
    await waitFor(() => { expect(loadImage).toHaveBeenCalled() })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(onSave).toHaveBeenCalledWith('提示词') })
  })

  it('cancels without saving, and renders nothing while closed', () => {
    const onClose = vi.fn()
    const { container, rerender } = render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词' }}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={vi.fn(async () => undefined)}
        onClose={onClose}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalled()
    rerender(
      <SaveTemplateDialog
        open={false}
        draft={null}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={vi.fn(async () => undefined)}
        onClose={onClose}
        t={t}
      />,
    )
    expect(container.querySelector('input')).toBeNull()
  })

  it('leaves a preview that resolves after the dialog closed unset', async () => {
    let settlePreview: ((url: string) => void) | undefined
    const pending = new Promise<string>((resolve) => { settlePreview = resolve })
    const loadImage = vi.fn(() => pending)
    const { rerender } = render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词', thumbnail }}
        loadImage={loadImage}
        onSave={vi.fn(async () => undefined)}
        onClose={vi.fn()}
        t={t}
      />,
    )
    await waitFor(() => { expect(loadImage).toHaveBeenCalled() })
    // Closed before the loader answered: the cleanup flips `live`, so the
    // resolved URL must not reach state.
    rerender(
      <SaveTemplateDialog
        open={false}
        draft={{ prompt: '提示词', thumbnail }}
        loadImage={loadImage}
        onSave={vi.fn(async () => undefined)}
        onClose={vi.fn()}
        t={t}
      />,
    )
    settlePreview?.('blob:late')
    await waitFor(() => { expect(loadImage).toHaveBeenCalledTimes(1) })
  })

  it('reports a rejected save that carried no Error as its own text', async () => {
    const onSave = vi.fn(async () => { throw 'plain reason' })
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词' }}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={onSave}
        onClose={vi.fn()}
        t={t}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('plain reason') })
  })

  it('only treats Enter as a submit key', async () => {
    const onSave = vi.fn(async () => undefined)
    render(
      <SaveTemplateDialog
        open
        draft={{ prompt: '提示词' }}
        loadImage={vi.fn(async () => 'blob:x')}
        onSave={onSave}
        onClose={vi.fn()}
        t={t}
      />,
    )
    fireEvent.keyDown(screen.getByLabelText('模板名称'), { key: 'Escape' })
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('createImage2SavedTemplatesStore', () => {
  it('starts unloaded and takes the Host list whole', () => {
    const store = createImage2SavedTemplatesStore().create()
    expect(store.getSnapshot()).toEqual({ items: [], order: [], loaded: false })
    store.actions.load({ items: [], order: ['tpl-ecommerce'] })
    expect(store.getSnapshot()).toEqual({ items: [], order: ['tpl-ecommerce'], logoRemovalAvailable: false, loaded: true })
  })
})

const scrollIntoView = vi.fn()
const scrollTo = vi.fn()

function renderNotice(source: Image2TemplateSaveNoticeSource, dictionary: typeof zh | typeof en = zh) {
  const useSavedNotice = bindSnapshotSelector(source.hooks.savedNotice)
  return render(
    <Image2TemplateSaveToast {...{
      useSavedNotice,
      dismiss: source.dismiss,
      requestReveal: source.requestReveal,
      t: makeTranslate(dictionary),
    } as Image2TemplateSaveToastProps} />,
  )
}

function historyRow(): Image2HistoryItem {
  return {
    jobId: 'j1' as Image2JobId,
    createdAt: Date.now(),
    sessionId: 's1' as Image2HistoryItem['sessionId'],
    prompt: '一只猫',
    generationPrompt: '一只猫',
    model: { model: 'gpt-image-2.5', quality: 'standard' },
    aspectRatio: '1:1',
    variants: 1,
    snapshot: {
      slots: [{ index: 0, status: 'succeeded', attempt: 1, image: thumbnail }],
      succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5',
    },
    references: [],
    favorite: false,
  }
}

function historyVerbs(saveTemplate: Image2HistoryVerbs['saveTemplate']): Image2HistoryVerbs {
  return {
    listHistory: async () => [historyRow()],
    setFavorite: vi.fn(async () => undefined),
    deleteJob: vi.fn(async () => undefined),
    attachImages: vi.fn(async () => undefined),
    loadImage: vi.fn(async () => 'blob:history'),
    saveTemplate,
  }
}

function jobProps(saveTemplate: Image2JobNodeProps['saveTemplate']): Image2JobNodeProps {
  return {
    ...jobStandard,
    node: {
      key: 'k', kind: 'image2-job', id: 'job-1', target: 'chat',
      anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
      data: {
        jobId: 'job-1' as Image2JobId,
        prompt: '组图里的猫',
        aspectRatio: '9:16',
        variants: 1,
        status: 'completed',
        settledOnce: true,
        model: { model: 'gpt-image-2.5', quality: 'standard' },
        snapshot: {
          slots: [{ index: 0, status: 'succeeded', attempt: 1, image: thumbnail }],
          succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5',
        },
      },
    },
    openFile: () => undefined,
    inspectCall: undefined,
    inspectRequest: undefined,
    forkAt: () => undefined,
    useTurnData: () => undefined,
    useDisclosure: () => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined }),
    useGroupAction: () => { throw new Error('unused group action') },
    usePresentation: unused,
    loadImage: async () => 'blob:job',
    retrySlot: async () => undefined,
    reedit: async () => ({ kind: 'filled' as const, skippedReferences: 0 }),
    useAsReference: async () => undefined,
    saveTemplate,
    split: { detectPanels: async () => [], splitPanels: async () => undefined },
    t,
  }
}

/** One save used by both entries: failure stays in the dialog, success raises the shared notice. */
function sharedSave(source: Image2TemplateSaveNoticeSource) {
  return async (input: { title: string }): Promise<void> => {
    if (input.title === '断网') throw new Error('offline')
    source.report({ id: 'saved-1', title: input.title })
  }
}

describe('save success notice', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('shows the same notice from history and from a job, and View is keyboard reachable', async () => {
    const source = createImage2TemplateSaveNotice()
    const saveTemplate = sharedSave(source)
    renderNotice(source)
    render(
      <Image2HistoryDialog
        open
        onClose={vi.fn()}
        onRestore={vi.fn()}
        verbs={historyVerbs(saveTemplate)}
        t={t}
      />,
    )
    await waitFor(() => { expect(screen.getByText('一只猫')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '存为灵感模板' }))
    fireEvent.click(await screen.findByRole('button', { name: '保存' }))
    const status = await screen.findByRole('status')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).toContain('已存为灵感模板「一只猫」')
    const view = screen.getByRole('button', { name: '查看' })
    expect(view.tabIndex).toBe(0)
    view.focus()
    expect(document.activeElement).toBe(view)
    fireEvent.click(view)
    expect(source.hooks.templateReveal.getSnapshot()).toMatchObject({ id: 'saved-1', seq: 2 })
    await waitFor(() => { expect(screen.queryByRole('status')).toBeNull() })

    const job = render(<Image2JobNode {...jobProps(saveTemplate)} />)
    fireEvent.click(within(job.container).getByRole('button', { name: '存为灵感模板' }))
    const name = await screen.findByLabelText('模板名称')
    fireEvent.change(name, { target: { value: '组图猫' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    const again = (await screen.findByText('已存为灵感模板「组图猫」')).closest('[role="status"]')
    if (again === null) throw new Error('Saved-template notice has no status role')
    expect(again.textContent).toContain('已存为灵感模板「组图猫」')
    expect(again.querySelector('button')?.textContent).toBe('查看')
  })

  it('keeps a failed save in the dialog and does not raise the success notice', async () => {
    const source = createImage2TemplateSaveNotice()
    renderNotice(source)
    render(
      <Image2HistoryDialog
        open
        onClose={vi.fn()}
        onRestore={vi.fn()}
        verbs={historyVerbs(sharedSave(source))}
        t={t}
      />,
    )
    await waitFor(() => { expect(screen.getByText('一只猫')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '存为灵感模板' }))
    const name = await screen.findByLabelText('模板名称')
    fireEvent.change(name, { target: { value: '断网' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect((await screen.findByRole('alert')).textContent).toBe('offline')
    expect(screen.queryByRole('status')).toBeNull()
    expect(source.hooks.savedNotice.getSnapshot()).toBeNull()
  })

  it('uses the English notice and View label', () => {
    const source = createImage2TemplateSaveNotice()
    source.report({ id: 's', title: 'Night' })
    renderNotice(source, en)
    const status = screen.getByRole('status')
    expect(status.textContent).toContain('Saved as inspiration template "Night"')
    expect(screen.getByRole('button', { name: 'View' })).toBeTruthy()
  })
})

let nextDockScope = 0

function renderDock(options: {
  source: Image2TemplateSaveNoticeSource
  blank: boolean
  generated: boolean
  active?: boolean
  /** The dock's `setHistoryOpen` does nothing, as if the history dialog could not be shut. */
  historyStaysOpen?: boolean
}) {
  const store = createImage2Store().create(`locate-${++nextDockScope}`)
  const focus = createSnapshotStore<string | null>(options.active === false ? null : 'image2')
  // The injected verb enters Image2 mode for this Session, as the chip's does.
  const takeFocus = vi.fn(() => { focus.set('image2') })
  if (options.generated) store.actions.markGenerated()
  const saved = {
    id: 's-new' as Image2SavedTemplateId,
    createdAt: 1,
    title: '猫片',
    prompt: '一只猫',
  }
  const view = render(<Image2Dock {...{
    sessionId: 's1',
    session: { blank: options.blank },
    useStore: bindSnapshotSelector(store),
    actions: options.historyStaysOpen === true
      ? { ...store.actions, setHistoryOpen: () => undefined }
      : store.actions,
    useInput: bindSnapshotSelector(createSnapshotStore(INPUT_STATE)),
    useToolFocus: bindSnapshotSelector(focus),
    useSubjectPanel: bindSnapshotSelector(createSnapshotStore(false)),
    useSavedTemplates: bindSnapshotSelector(createSnapshotStore({
      items: [saved], order: ['s-new'], loaded: true,
    })),
    useTemplateReveal: bindSnapshotSelector(options.source.hooks.templateReveal),
    clearTemplateReveal: options.source.clearReveal,
    takeFocus,
    refreshTemplates: async () => undefined,
    saveTemplate: async () => undefined,
    renameTemplate: async () => undefined,
    deleteTemplate: async () => undefined,
    setTemplateOrder: async () => undefined,
    listReferences: () => [],
    listSubjectHistory: async () => [],
    loadImage: async () => 'blob:x',
    createSubject: () => undefined,
    closeSubjectPanel: () => undefined,
    listHistory: async () => [],
    setFavorite: async () => undefined,
    deleteJob: async () => undefined,
    attachImages: async () => undefined,
    reedit: async () => ({ kind: 'filled' as const, skippedReferences: 0 }),
    bindRefill: () => () => undefined,
    t,
  } as Image2DockProps} />)
  return { store, focus, takeFocus, unmount: view.unmount.bind(view) }
}

function domRect(left: number, right: number): DOMRect {
  return {
    x: left, y: 0, left, top: 0, right, bottom: 48,
    width: right - left, height: 48, toJSON: () => ({}),
  }
}

/** Report one saved card outside a 320px track, then restore layout reads. */
function stubCardBox(box: { left: number; right: number }): () => void {
  // oxlint-disable-next-line typescript/unbound-method -- Saved only for exact restoration onto the prototype, never called unbound.
  const previous = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.getAttribute('data-image2-template-card') === 's-new') return domRect(box.left, box.right)
    if (this.hasAttribute('data-image2-template-track')) return domRect(0, 320)
    return domRect(0, 0)
  }
  return () => { HTMLElement.prototype.getBoundingClientRect = previous }
}

function motion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }))
}

describe('save success notice presses', () => {
  it('locates when the press lands on the notice and not only on 查看', () => {
    const source = createImage2TemplateSaveNotice()
    source.report({ id: 'saved-1', title: '猫片' })
    renderNotice(source)
    fireEvent.click(screen.getByRole('status'))
    expect(source.hooks.templateReveal.getSnapshot()).toMatchObject({ id: 'saved-1', seq: 2 })
  })
})

describe('locating a just-saved template', () => {
  beforeEach(() => {
    scrollIntoView.mockClear()
    scrollTo.mockClear()
    Element.prototype.scrollIntoView = scrollIntoView
    HTMLElement.prototype.scrollTo = scrollTo
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('scrolls the new card when the track is on screen and does not open Manage templates', () => {
    motion(false)
    const source = createImage2TemplateSaveNotice()
    const dock = renderDock({ source, blank: true, generated: false })
    act(() => { source.requestReveal('s-new') })
    const card = document.querySelector('[data-image2-template-card="s-new"]')
    expect(card?.getAttribute('data-image2-template-highlight')).toBe('flash')
    expect(card?.className.split(' ')).toContain(templateCss.flash)
    expect(card?.textContent).toContain('我的模板')
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest', inline: 'nearest', behavior: 'auto',
    })
    expect(scrollTo).not.toHaveBeenCalled()
    expect(dock.store.getSnapshot().templatesOpen).toBe(false)
  })

  it('pulls a snapped-back card into the track from either side', () => {
    motion(false)
    const restore = stubCardBox({ left: -180, right: -12 })
    try {
      const source = createImage2TemplateSaveNotice()
      renderDock({ source, blank: true, generated: false })
      act(() => { source.requestReveal('s-new') })
      expect(scrollTo).toHaveBeenCalledWith({ left: -180, top: 0, behavior: 'auto' })
    } finally {
      restore()
    }
    scrollTo.mockClear()
    const restoreRight = stubCardBox({ left: 900, right: 1068 })
    try {
      const source = createImage2TemplateSaveNotice()
      renderDock({ source, blank: true, generated: false })
      act(() => { source.requestReveal('s-new') })
      expect(scrollTo).toHaveBeenCalledWith({ left: 748, top: 0, behavior: 'auto' })
    } finally {
      restoreRight()
    }
  })

  it('opens Manage templates on the new row when the track is folded', () => {
    motion(false)
    const source = createImage2TemplateSaveNotice()
    const dock = renderDock({ source, blank: true, generated: true })
    expect(document.querySelector('[data-image2-template-track]')).toBeNull()
    act(() => { source.requestReveal('s-new') })
    const row = document.querySelector('[data-image2-template-row="s-new"]')
    expect(dock.store.getSnapshot().templatesOpen).toBe(true)
    expect(row?.getAttribute('data-image2-template-highlight')).toBe('flash')
    expect(row?.textContent).toContain('猫片')
    expect(row?.textContent).toContain('我的模板')
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest', inline: 'nearest', behavior: 'auto',
    })
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('does not flash when reduced motion is requested, and still scrolls', () => {
    motion(true)
    const source = createImage2TemplateSaveNotice()
    renderDock({ source, blank: true, generated: false })
    act(() => { source.requestReveal('s-new') })
    const card = document.querySelector('[data-image2-template-card="s-new"]')
    expect(card?.getAttribute('data-image2-template-highlight')).toBe('steady')
    expect(card?.className.split(' ')).not.toContain(templateCss.flash)
    expect(card?.className.split(' ')).toContain(templateCss.highlight)
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest', inline: 'nearest', behavior: 'auto',
    })
  })

  it('treats a missing matchMedia as motion allowed', () => {
    const previous = globalThis.matchMedia
    Reflect.deleteProperty(globalThis, 'matchMedia')
    try {
      const cards = image2TemplateCards({
        saved: [{
          id: 's-new' as Image2SavedTemplateId, createdAt: 1, title: '猫片', prompt: '一只猫',
        }],
        order: ['s-new'],
        t,
      })
      render(
        <Image2TemplateTrack
          cards={cards}
          activeId={null}
          highlightId="s-new"
          onApply={vi.fn()}
          onReorder={vi.fn()}
          loadImage={async () => 'blob:x'}
          label="生成模板"
          t={t}
        />,
      )
      const card = document.querySelector('[data-image2-template-card="s-new"]')
      expect(card?.getAttribute('data-image2-template-highlight')).toBe('flash')
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, 'matchMedia')
      else globalThis.matchMedia = previous
    }
  })

  it('does not scroll a card the track does not hold, or a closed manage dialog', () => {
    const cards = image2TemplateCards({ saved: [], order: [], t })
    const verbs: Image2TemplateVerbs = {
      renameTemplate: async () => undefined,
      deleteTemplate: async () => undefined,
      setTemplateOrder: async () => undefined,
      loadImage: async () => 'blob:x',
    }
    render(
      <Image2TemplateTrack
        cards={cards}
        activeId={null}
        highlightId="missing"
        onApply={vi.fn()}
        onReorder={vi.fn()}
        loadImage={verbs.loadImage}
        label="生成模板"
        t={t}
      />,
    )
    render(
      <Image2TemplatesDialog
        open={false}
        highlightId="s-new"
        onClose={vi.fn()}
        cards={cards}
        onApply={vi.fn()}
        verbs={verbs}
        onChanged={vi.fn()}
        t={t}
      />,
    )
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('keeps a locate request pending until the saved card is rendered', () => {
    const onLocated = vi.fn()
    const card = image2TemplateCards({
      saved: [{
        id: 's-new' as Image2SavedTemplateId, createdAt: 1, title: '猫片', prompt: '一只猫',
      }],
      order: ['s-new'],
      t,
    })
    const props = {
      activeId: null,
      onApply: vi.fn(),
      onReorder: vi.fn(),
      loadImage: async () => 'blob:x',
      label: '生成模板',
      highlightId: 's-new',
      highlightSeq: 7,
      onLocated,
      t,
    }
    const view = render(<Image2TemplateTrack {...props} cards={[]} />)
    expect(onLocated).not.toHaveBeenCalled()
    view.rerender(<Image2TemplateTrack {...props} cards={card} />)
    expect(onLocated).toHaveBeenCalledWith(7)
    expect(scrollIntoView).toHaveBeenCalled()
  })

  it('drops the emphasis when the highlight window ends, and not after the dock unmounts', () => {
    vi.useFakeTimers()
    const source = createImage2TemplateSaveNotice()
    const dock = renderDock({ source, blank: false, generated: false })
    act(() => { source.requestReveal('s-new') })
    expect(source.hooks.templateReveal.getSnapshot()).not.toBeNull()
    dock.unmount()
    act(() => { vi.advanceTimersByTime(1_600) })
    expect(source.hooks.templateReveal.getSnapshot()).not.toBeNull()

    renderDock({ source, blank: false, generated: false })
    act(() => { source.requestReveal('s-new') })
    act(() => { vi.advanceTimersByTime(1_600) })
    expect(source.hooks.templateReveal.getSnapshot()).toBeNull()
  })

  describe('while Image2 does not hold the composer', () => {
    it('enters Image2 mode and opens Manage templates on the new row when the track is folded', () => {
      motion(false)
      const source = createImage2TemplateSaveNotice()
      const dock = renderDock({ source, blank: false, generated: false, active: false })
      expect(document.querySelector('[data-image2-template-row]')).toBeNull()

      act(() => { source.requestReveal('s-new') })
      expect(dock.takeFocus).toHaveBeenCalledTimes(1)
      expect(dock.focus.getSnapshot()).toBe('image2')
      expect(dock.store.getSnapshot().templatesOpen).toBe(true)
      const row = document.querySelector('[data-image2-template-row="s-new"]')
      expect(row?.getAttribute('data-image2-template-highlight')).toBe('flash')
      expect(scrollIntoView).toHaveBeenCalled()
    })

    it('enters Image2 mode and scrolls the track of a blank Session', () => {
      motion(false)
      const source = createImage2TemplateSaveNotice()
      const dock = renderDock({ source, blank: true, generated: false, active: false })
      expect(document.querySelector('[data-image2-template-track]')).toBeNull()

      act(() => { source.requestReveal('s-new') })
      expect(dock.takeFocus).toHaveBeenCalledTimes(1)
      const card = document.querySelector('[data-image2-template-card="s-new"]')
      expect(card?.getAttribute('data-image2-template-highlight')).toBe('flash')
      expect(dock.store.getSnapshot().templatesOpen).toBe(false)
    })

    it('does not touch the composer when Image2 already holds it', () => {
      const source = createImage2TemplateSaveNotice()
      const dock = renderDock({ source, blank: false, generated: false })
      act(() => { source.requestReveal('s-new') })
      expect(dock.takeFocus).not.toHaveBeenCalled()
    })

    it('shuts a leftover history dialog once it has entered the mode', () => {
      const source = createImage2TemplateSaveNotice()
      const dock = renderDock({ source, blank: true, generated: false, active: false })
      act(() => { dock.store.actions.setHistoryOpen(true) })
      act(() => { source.requestReveal('s-new') })
      expect(dock.store.getSnapshot().historyOpen).toBe(false)
      expect(screen.queryByRole('dialog', { name: t('history.title') })).toBeNull()
    })
  })

  describe('an unanswered View press', () => {
    const pending = (source: Image2TemplateSaveNoticeSource) => source.hooks.templateReveal.getSnapshot()

    afterEach(() => { vi.useRealTimers() })

    it('is dropped once the pending window ends, so a later Session is not switched', () => {
      vi.useFakeTimers()
      const source = createImage2TemplateSaveNotice()
      source.requestReveal('s-new')
      vi.advanceTimersByTime(IMAGE2_TEMPLATE_REVEAL_PENDING_MS - 1)
      expect(pending(source)).not.toBeNull()
      vi.advanceTimersByTime(1)
      expect(pending(source)).toBeNull()
    })

    it('is not dropped early by the timer of an older press', () => {
      vi.useFakeTimers()
      const source = createImage2TemplateSaveNotice()
      source.requestReveal('first')
      vi.advanceTimersByTime(6_000)
      source.requestReveal('second')
      vi.advanceTimersByTime(6_000)
      expect(pending(source)).toMatchObject({ id: 'second' })
      vi.advanceTimersByTime(IMAGE2_TEMPLATE_REVEAL_PENDING_MS)
      expect(pending(source)).toBeNull()
    })

    it('stops counting once the dock clears the emphasis', () => {
      vi.useFakeTimers()
      const source = createImage2TemplateSaveNotice()
      source.requestReveal('s-new')
      source.clearReveal()
      expect(pending(source)).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('with the history dialog open', () => {
    const historyDialog = () => screen.queryByRole('dialog', { name: t('history.title') })

    it('closes it when View arrives, then scrolls and emphasizes the track card', async () => {
      motion(false)
      const source = createImage2TemplateSaveNotice()
      const dock = renderDock({ source, blank: true, generated: false })
      await act(async () => { dock.store.actions.setHistoryOpen(true) })
      expect(historyDialog()).not.toBeNull()
      expect(scrollIntoView).not.toHaveBeenCalled()

      act(() => { source.requestReveal('s-new') })
      expect(dock.store.getSnapshot().historyOpen).toBe(false)
      expect(historyDialog()).toBeNull()
      const card = document.querySelector('[data-image2-template-card="s-new"]')
      expect(card?.getAttribute('data-image2-template-highlight')).toBe('flash')
      expect(scrollIntoView).toHaveBeenCalledWith({
        block: 'nearest', inline: 'nearest', behavior: 'auto',
      })
      expect(dock.store.getSnapshot().templatesOpen).toBe(false)
    })

    it('hands over to Manage templates on the new row when the track is folded', async () => {
      motion(false)
      const source = createImage2TemplateSaveNotice()
      const dock = renderDock({ source, blank: true, generated: true })
      await act(async () => { dock.store.actions.setHistoryOpen(true) })
      expect(historyDialog()).not.toBeNull()

      act(() => { source.requestReveal('s-new') })
      expect(dock.store.getSnapshot().historyOpen).toBe(false)
      expect(dock.store.getSnapshot().templatesOpen).toBe(true)
      expect(historyDialog()).toBeNull()
      expect(screen.getByRole('dialog', { name: t('template.manage.title') })).toBeTruthy()
      const row = document.querySelector('[data-image2-template-row="s-new"]')
      expect(row?.getAttribute('data-image2-template-highlight')).toBe('flash')
    })

    it('starts the highlight window only once the history dialog is gone', () => {
      vi.useFakeTimers()
      motion(false)
      const source = createImage2TemplateSaveNotice()
      const dock = renderDock({ source, blank: true, generated: false, historyStaysOpen: true })
      act(() => { dock.store.actions.setHistoryOpen(true) })

      act(() => { source.requestReveal('s-new') })
      const card = () => document.querySelector('[data-image2-template-card="s-new"]')
      expect(card()?.getAttribute('data-image2-template-highlight')).toBeNull()
      expect(scrollIntoView).not.toHaveBeenCalled()
      // The window has not begun, so waiting behind the mask cannot use it up.
      act(() => { vi.advanceTimersByTime(5_000) })
      expect(source.hooks.templateReveal.getSnapshot()).not.toBeNull()

      act(() => { dock.store.actions.setHistoryOpen(false) })
      expect(card()?.getAttribute('data-image2-template-highlight')).toBe('flash')
      expect(scrollIntoView).toHaveBeenCalled()
      act(() => { vi.advanceTimersByTime(1_600) })
      expect(source.hooks.templateReveal.getSnapshot()).toBeNull()
    })
  })
})
