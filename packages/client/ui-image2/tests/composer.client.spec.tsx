// @vitest-environment jsdom
/**
 * Image2 composer-mode: chip toggle and Send interceptor, template dock,
 * structured dual slots, job Node stop/gallery, history reuse, prompt handoff.
 */
import { useLayoutEffect, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { responsiveHooks, themeHooks,
  bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot,
} from '@deepseek-ai/dsh-client-test-runtime'
import {
  createSnapshotStore, type ObservableSnapshot, type SnapshotSelectorHook,
} from '@deepseek-ai/dsh-client-store'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerTool, ConversationMatch, DraftAttachmentId,
  InputActions, InputState, TokenSpan,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  Image2GenerateRequest, Image2HistoryItem, Image2JobId, Image2JobSnapshot, Image2ModelSelection,
  Image2ReferenceModelResult, Image2SavedTemplateId,
} from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_LAYER_SPLIT_INSTRUCTION, image2JobEventDataOf } from '@deepseek-ai/dsh-image2-mode/types'
import type { GrsaiModelStatusSnapshot } from '@deepseek-ai/dsh-grsai-model-status/types'
import { apply as applyComposer, inject as composerInject } from '../src/client/composer.ts'
import { Image2Chip, type Image2ChipProps } from '../src/client/Image2Chip.tsx'
import { Image2Dock, type Image2DockProps } from '../src/client/Image2Dock.tsx'
import { Image2JobNode, type Image2JobNodeProps } from '../src/client/Image2JobNode.tsx'
import { Image2UsePrompt } from '../src/client/Image2UsePrompt.tsx'
import { tileSize } from '../src/client/ImageGallery.tsx'
import { RatioGlyph } from '../src/client/RatioGlyph.tsx'
import { StructuredAttachments } from '../src/client/StructuredAttachments.tsx'
import { IMAGE2_VARIANT_COUNTS, image2AspectRatioOf } from '../src/client/constants.ts'
import { image2JobDefinition, type Image2JobChatData } from '../src/client/image2-job-definition.ts'
import { image2SplitDefinition } from '../src/client/image2-split-definition.ts'
import { image2LayersDefinition } from '../src/client/Image2LayerNode.tsx'
import { SessionInputShell } from '../../ui-conversation/src/client/input/facade.ts'
import type { Image2SavedTemplatesState } from '../src/client/saved-templates.ts'
import type { Image2HistoryPick } from '../src/client/SubjectPanel.tsx'
import { zh } from '../src/client/locales.ts'
import type { Image2TemplateReveal } from '../src/client/template-save-notice.ts'
import { refillImage2Composer } from '../src/client/reedit.ts'
import { createImage2Store } from '../src/client/stores.ts'
import { applyImage2Template, image2Template, viralHeroPrompt } from '../src/client/templates.ts'

/** One `slots.register` call: the entry's declaration plus its Component. */
interface Registered {
  name: string
  label?: () => string
  inject?: (sessionId: string) => unknown
}
type StructuredAttachmentsProps = Parameters<typeof StructuredAttachments>[0]

afterEach(() => {
  cleanup()
  delete (globalThis as { __dshImage2GallerySelection__?: unknown }).__dshImage2GallerySelection__
  document.getElementById('image2-selection-dock-host')?.remove()
})

// jsdom implements no layout, so Element.scrollIntoView is absent; the job
// node's reveal effect calls it on every run it opens.
const scrollIntoView = vi.fn()
Element.prototype.scrollIntoView = scrollIntoView

const t = makeTranslate(zh)

function makeStore(scopeKey: string) {
  const inst = createImage2Store().create(scopeKey)
  return {
    useStore: bindSnapshotSelector(inst),
    actions: inst.actions,
    getState: () => inst.getSnapshot(),
  }
}

/** Hover a submenu parent row; child cards portal to document.body. */
function hoverMenuRow(row: HTMLElement): void {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  fireEvent.pointerEnter(row.parentElement as HTMLElement)
}

describe('reference preferences', () => {
  it('migrates a session-scoped v8 value and keeps an explicit empty selection on reload', () => {
    const scope = 'reference-preference-migration'
    const oldKey = `dsh.image2.mode.v8.${scope}`
    const key = `dsh.image2.mode.v11.${scope}`
    localStorage.removeItem(key)
    localStorage.setItem(oldKey, JSON.stringify({
      templateId: null, model: { model: 'gpt-image-2.5', quality: 'standard' },
      includeReferenceModels: true, aspectRatio: '9:16', variants: 1,
      edgeMode: 'fringe', historyOpen: false, templatesOpen: false, generated: false,
    }))
    const migrated = createImage2Store().create(scope)
    expect(migrated.getSnapshot().includeReferenceModels).toBe(true)
    expect(migrated.getSnapshot().referenceModels).toBeNull()
    expect(migrated.getSnapshot()).not.toHaveProperty('viralDegree')
    migrated.actions.setReferenceModels([])
    expect(createImage2Store().create(scope).getSnapshot().referenceModels).toEqual([])
    localStorage.removeItem(oldKey)
    localStorage.removeItem(key)
    const v9Scope = 'reference-preference-v9'
    const v9Key = `dsh.image2.mode.v9.${v9Scope}`
    const v10Key = `dsh.image2.mode.v11.${v9Scope}`
    localStorage.setItem(v9Key, JSON.stringify({
      templateId: null, model: { model: 'gpt-image-2.5', quality: 'standard' },
      includeReferenceModels: true, referenceModels: ['gpt-image-2.5'], aspectRatio: '9:16', variants: 1,
      edgeMode: 'fringe', historyOpen: false, templatesOpen: false, generated: false,
    }))
    const fromV9 = createImage2Store().create(v9Scope)
    expect(fromV9.getSnapshot().referenceModels).toEqual(['gpt-image-2.5'])
    expect(fromV9.getSnapshot()).not.toHaveProperty('viralDegree')
    localStorage.removeItem(v9Key)
    localStorage.removeItem(v10Key)
    const v10Scope = 'reference-preference-v10'
    const storedV10 = `dsh.image2.mode.v10.${v10Scope}`
    const storedV11 = `dsh.image2.mode.v11.${v10Scope}`
    localStorage.setItem(storedV10, JSON.stringify({
      templateId: 'tpl-viral-hero', model: { model: 'gpt-image-2.5', quality: 'standard' },
      includeReferenceModels: false, referenceModels: null, aspectRatio: '4:3', variants: 2,
      edgeMode: 'plain', viralDegree: 'mid', historyOpen: false, templatesOpen: false, generated: true,
    }))
    const fromV10 = createImage2Store().create(v10Scope)
    expect(fromV10.getSnapshot()).toMatchObject({
      aspectRatio: '4:3', edgeMode: 'plain', generated: true, variants: 2,
    })
    expect(fromV10.getSnapshot()).not.toHaveProperty('viralDegree')
    expect(JSON.parse(localStorage.getItem(storedV11) ?? '{}')).not.toHaveProperty('viralDegree')
    localStorage.removeItem(storedV10)
    localStorage.removeItem(storedV11)
  })
})

const TOOLS = [{ id: 'image2', label: '生成图片' }] as const

/** Root-context members the composer plugin needs beyond the faked services. */
function fakeRoot() {
  return {
    effect: (start: () => unknown) => { start() },
    get: (name: string) => name === 'inputTriggers'
      ? { registerSource: () => () => undefined }
      : undefined,
  }
}

/** Saved-template cache hook: this build's own templates, nothing saved yet. */
function makeSavedTemplates(
  state: Partial<Pick<Image2SavedTemplatesState, 'items' | 'order'>> = {},
): SnapshotSelectorHook<Image2SavedTemplatesState> {
  return bindSnapshotSelector(createSnapshotStore<Image2SavedTemplatesState>({
    items: state.items ?? [], order: state.order ?? [], loaded: true,
  }))
}

/** The template and history verbs every dock render needs. */
function dockVerbs() {
  return {
    refreshTemplates: vi.fn(async () => undefined),
    saveTemplate: vi.fn(async () => undefined),
    renameTemplate: vi.fn(async () => undefined),
    deleteTemplate: vi.fn(async () => undefined),
    setTemplateOrder: vi.fn(async () => undefined),
    useSavedTemplates: makeSavedTemplates(),
  }
}

/** Focus source for the dock, which reads the registry instead of the store. */
function makeFocus(focused: boolean) {
  return bindSnapshotSelector(createSnapshotStore<string | null>(focused ? 'image2' : null))
}

const SID = 's1' as SessionId

const INPUT_STATE: InputState = {
  draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
}

/** Framework seat this surface never reads; a spec that starts reading it fails loudly. */
const unused = (): never => {
  throw new Error('framework seat unused by this composer surface')
}

const inputActions = {
  captureInsertion: (): TokenSpan => ({ start: 0, end: 0, draftRev: 0 }),
  insertText: () => false,
  insertQuote: () => false,
  setDraft: () => undefined,
  persistDraft: () => undefined,
  addAttachments: () => true,
  removeAttachment: () => undefined,
  pruneAttachments: () => undefined,
  submit: () => undefined,
} satisfies InputActions

/** Framework seats of a session-scope composer slot component. */
const standard: StandardPropsOf<'conversation.input.left'> = {
  ...responsiveHooks(), ...themeHooks(),
  sessionId: SID,
  useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(SID))),
  useContextMenu: contextMenuHook(),
  useProjection: () => undefined,
  useConversation: unused,
  useInput: bindSnapshotSelector(createSnapshotStore(INPUT_STATE)),
  inputActions,
  useChat: unused,
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  usePanelInfo: unused,
  useTrajectory: unused,
  useWorkspaces: unused,
  useResource: unused,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
}

/** The seats an Image2 job render inherits unchanged: framework standard, Chat Node owner, and inject hooks. */
type JobNodeSeats = Omit<Image2JobNodeProps,
  'node' | 'loadImage' | 'retrySlot' | 'reedit' | 'useAsReference' | 'saveTemplate' | 'split' | 't'
>

const nodeSeats: JobNodeSeats = {
  ...standard,
  openFile: () => undefined,
  inspectCall: undefined,
  inspectRequest: undefined,
  forkAt: () => undefined,
  useTurnData: () => undefined,
  useDisclosure: () => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined }),
  useGroupAction: () => { throw new Error('unused group action') },
  usePresentation: unused,
}

/** One job Node's data as a case writes it: the job id is a plain string the Node factory brands. */
type JobData = Omit<Image2JobChatData, 'settledOnce' | 'jobId'> & {
  readonly jobId: string
  /** A case pins this when it drives an in-place re-run; otherwise the factory derives it from `status`. */
  readonly settledOnce?: boolean
}

/** The settled-once flag of one case: what it pinned, or true once the job reported its end. */
function settledOnceOf(data: JobData): boolean {
  return data.settledOnce ?? data.status === 'completed'
}

/** One job's Chat Node: every case anchors at seq 1 with an unresolved Location. */
function jobNodeView(data: JobData, key = 'k', id = 'job-1'): Image2JobNodeProps['node'] {
  return {
    key, kind: 'image2-job', id, target: 'chat',
    anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
    data: { ...data, jobId: data.jobId as Image2JobId, settledOnce: settledOnceOf(data) },
  }
}

/** The complete props of one `Image2JobNode` render; `over` carries the verbs and data the case varies. */
function jobNodeProps(
  data: JobData,
  over: Partial<Image2JobNodeProps> = {},
  key = 'k',
  id = 'job-1',
): Image2JobNodeProps {
  return {
    ...nodeSeats,
    node: jobNodeView(data, key, id),
    loadImage: vi.fn(async () => 'blob:job'),
    retrySlot: vi.fn(async () => undefined),
    reedit: vi.fn(async () => ({ kind: 'filled' as const, skippedReferences: 0 })),
    useAsReference: vi.fn(async () => undefined),
    saveTemplate: vi.fn(async () => undefined),
    split: { detectPanels: vi.fn(), splitPanels: vi.fn() },
    t,
    ...over,
  }
}

/** One composer Send attempt; a test overrides only the fields Image2 reads. */
function send(over: Partial<ComposerSubmitRequest>): ComposerSubmitRequest {
  return {
    sessionId: SID, text: '', draftText: '', references: [], attachmentIds: [],
    mode: 'queue', signal: new AbortController().signal, ...over,
  }
}

/** The composer's owner share: a blank or ongoing Session beside an empty draft. */
function dockSession(blank: boolean) {
  return { ...sessionSnapshot(SID), blank }
}

/** The complete dock props for one render; `over` carries what the case varies. */
function dockProps(
  store: ReturnType<typeof makeStore>,
  over: Partial<Image2DockProps> = {},
): Image2DockProps {
  return {
    ...standard,
    ...dockVerbs(),
    session: dockSession(true),
    input: INPUT_STATE,
    useStore: store.useStore,
    actions: store.actions,
    useToolFocus: makeFocus(true),
    useSubjectPanel: bindSnapshotSelector(createSnapshotStore<boolean>(false)),
    listReferences: () => [],
    listSubjectHistory: async () => [],
    loadImage: async () => 'blob:x',
    createSubject: vi.fn(),
    closeSubjectPanel: vi.fn(),
    listHistory: async () => [],
    setFavorite: vi.fn(),
    deleteJob: vi.fn(),
    attachImages: vi.fn(),
    useTemplateReveal: bindSnapshotSelector(createSnapshotStore<Image2TemplateReveal | null>(null)),
    clearTemplateReveal: () => undefined,
    takeFocus: () => undefined,
    reedit: vi.fn(async () => ({ kind: 'filled' as const, skippedReferences: 0 })),
    bindRefill: () => () => undefined,
    t,
    ...over,
  }
}

/** One structured rail render; `over` carries this case's drafts and spies. */
function structuredProps(
  store: ReturnType<typeof makeStore>,
  over: Partial<StructuredAttachmentsProps> = {},
): StructuredAttachmentsProps {
  return {
    ...standard,
    attachments: [],
    canAcceptDrop: true,
    canSubmit: true,
    onAddFiles: vi.fn(),
    onRemoveAttachment: vi.fn(),
    uploads: {},
    onRetryFile: () => undefined,
    uploadFailureText: reason => reason,
    useStore: store.useStore,
    actions: store.actions,
    t,
    ...over,
  }
}

const snapshot: Image2JobSnapshot = {
  slots: [{
    index: 0, status: 'succeeded', attempt: 1,
    image: {
      attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png', bytes: 3, width: 64, height: 64,
    },
  }],
  succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5',
}

describe('composer nested plugin', () => {
  it('injects remote.image2 and registers chip, dock, attachments, node, character desk, handoff', () => {
    expect(composerInject).toEqual([
      'slots', 'remote', 'remote.image2', 'conversation', 'uiConversation', 'locale', 'sessions',
      'inputTriggers', 'connection',
    ])
    const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    const uiConversation = { events: { register: vi.fn() } }
    applyComposer({
      slots,
      uiConversation,
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => TOOLS, subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(),
        serializeDraftAttachments: vi.fn(),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        resolveImage: vi.fn(),
        createDrafts: vi.fn(),
        resolveDraftAttachments: () => [],
        input: { for: vi.fn() },
      },
      ...fakeRoot(),
      locale: { bind: () => t },
      remote: {
        $on: () => () => undefined,
        image2: { generate: vi.fn(), list: vi.fn(), setFavorite: vi.fn(), delete: vi.fn(), cancel: vi.fn() },
      },
      sessions: { scope: vi.fn() },
    } as never)
    expect(uiConversation.events.register).toHaveBeenCalledWith(image2JobDefinition)
    expect(uiConversation.events.register).toHaveBeenCalledWith(image2SplitDefinition)
    expect(uiConversation.events.register).toHaveBeenCalledWith(image2LayersDefinition)
    const calls = register.mock.calls
    const names = calls.map(([options]) => options.name)
    expect(names).toEqual([
      'conversation.input.left',
      'conversation.input.dock',
      'conversation.input.attachments.structured',
      'conversation.chat.node',
      'conversation.chat.node',
      'conversation.chat.node',
      'tool.call.imagePrompt.actions',
      'conversation.input.left',
      'conversation.localActivity',
      'shell.overlay',
    ])
    // The tool row projects this label for menus that never mount the entry.
    expect(calls[0]?.[0].label?.()).toBe('图片生成')
  })

  it('resolves dock image reads through the conversation image seam', async () => {
    const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    const resolveImage = vi.fn(async () => 'blob:dock')
    applyComposer({
      slots,
      uiConversation: { events: { register: vi.fn() } },
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => TOOLS, subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(),
        serializeDraftAttachments: vi.fn(),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        resolveImage,
        createDrafts: vi.fn(),
        resolveDraftAttachments: () => [],
        input: { for: vi.fn() },
      },
      ...fakeRoot(),
      locale: { bind: () => t },
      remote: {
        $on: () => () => undefined,
        image2: { generate: vi.fn(), list: vi.fn(), setFavorite: vi.fn(), delete: vi.fn(), cancel: vi.fn() },
      },
      sessions: { scope: vi.fn() },
    } as never)
    const calls = register.mock.calls
    const dock = calls[1]?.[0].inject?.('s1') as {
      loadImage: (ref: ImageAttachmentRef, variant: 'display' | 'original') => Promise<string>
    }
    const ref = {
      attachmentId: 'sha256:dock', mediaType: 'image/png', bytes: 3, width: 64, height: 64,
    } as ImageAttachmentRef
    // The dock asks for tiles, never the stored bytes: opening and downloads
    // resolve their own full-resolution reads through the same seam.
    await expect(dock.loadImage(ref, 'display')).resolves.toBe('blob:dock')
    expect(resolveImage).toHaveBeenCalledWith('s1', ref, 'display')
  })

  it('routes chip and prompt-handoff focus requests to the conversation registry', () => {
    const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    const setToolFocus = vi.fn()
    const setToolPlaceholder = vi.fn()
    applyComposer({
      slots,
      uiConversation: { events: { register: vi.fn() } },
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: setToolFocus, storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: setToolPlaceholder, storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => TOOLS, subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(),
        serializeDraftAttachments: vi.fn(),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        resolveImage: vi.fn(),
        createDrafts: vi.fn(),
        resolveDraftAttachments: () => [],
        input: { for: vi.fn() },
      },
      ...fakeRoot(),
      remote: {
        $on: () => () => undefined,
        image2: { generate: vi.fn(), list: vi.fn(), setFavorite: vi.fn(), delete: vi.fn(), cancel: vi.fn() },
      },
      sessions: { scope: vi.fn() },
      locale: { bind: () => t },
    } as never)
    const calls = register.mock.calls
    const chip = calls[0]?.[0].inject?.('s1') as {
      setFocus: (id: string | null) => void
      setPlaceholder: (text: string | null) => void
    }
    // Image2 generates through its own Remote, so every focus request also asks
    // the composer to hide the model + reasoning seats.
    chip.setFocus('image2')
    expect(setToolFocus).toHaveBeenCalledWith('s1', 'image2', { hidesModelSeat: true })
    chip.setFocus(null)
    expect(setToolFocus).toHaveBeenCalledWith('s1', null, { hidesModelSeat: true })
    chip.setPlaceholder('描述下一张图…')
    expect(setToolPlaceholder).toHaveBeenCalledWith('s1', '描述下一张图…')
    const handoff = calls[6]?.[0].inject?.('s1') as { setFocus: () => void }
    handoff.setFocus()
    expect(setToolFocus).toHaveBeenLastCalledWith('s1', 'image2', { hidesModelSeat: true })
  })
})

describe('Image2Chip', () => {
  it('toggles focus, drives params, publishes generate placeholder, and intercepts Send', async () => {
    const store = makeStore('chip-toggle')
    const setPresentation = vi.fn()
    const setPlaceholder = vi.fn()
    let interceptor: ComposerSubmitInterceptor | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    const releaseDraftAttachment = vi.fn()
    const setSubjectBlock = vi.fn()
    const setDraft = vi.fn()
    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      return <Image2Chip {...chipProps({
        useStore: store.useStore,
        actions: store.actions,
        inputActions: { ...inputActions, setDraft },
        useToolFocus: focusOf(focusedId),
        setFocus: setFocusedId,
        setPlaceholder,
        setPresentation,
        registerSubmitInterceptor: (fn) => {
          interceptor = fn
          return () => { interceptor = undefined }
        },
        releaseDraftAttachment,
        setSubjectBlock,
        dropSubjectsOfImage: vi.fn(),
        endSubjectSend: vi.fn(),
        submit,
        t,
      })} />
    }
    render(<Harness />)
    const chip = screen.getByRole('button', { name: '打开生成图片模式' })
    fireEvent.click(chip)
    await waitFor(() => { expect(screen.getByLabelText('画面比例')).toBeTruthy() })
    expect(setPlaceholder).toHaveBeenCalledWith('描述下一张图…')
    expect(setPresentation).toHaveBeenCalledWith({ kind: 'rail', maxImages: 6 })
    expect(interceptor).toBeDefined()
    // Focused ModeChip keeps template / model / quality / ratio / count / exit
    // on the composer tool row — no independent params toolbar above the input.
    expect(screen.queryByRole('toolbar', { name: '生成参数' })).toBeNull()
    expect(screen.getByRole('button', { name: '生成模板' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '模型' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '清晰度' })).toBeTruthy()
    // Reference toggle lives in the model menu footer — not a sibling chip on the row.
    expect(screen.queryByRole('button', { name: '同时出参考模型（额外 5 个）' })).toBeNull()
    expect(document.querySelector('[class*="referenceBadge"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const referenceModelsToggle = screen.getByRole('menuitem', { name: '同时出参考 · +5' })
    expect(referenceModelsToggle.textContent).toBe('同时出参考 · +5')
    fireEvent.click(referenceModelsToggle)
    expect(store.getState().includeReferenceModels).toBe(true)
    expect(document.querySelector('[class*="referenceBadge"]')?.textContent).toBe('+5')
    // Toggle stays in the open model menu and shows as selected.
    expect(screen.getByRole('menuitem', { name: '同时出参考 · +5' }).className).toMatch(/selected/)
    fireEvent.click(screen.getByRole('button', { name: '模型' })) // close
    expect(screen.getByRole('button', { name: '生成张数' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '退出生成图片模式' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '画面比例' }))
    fireEvent.click(screen.getByRole('button', { name: '画面比例' }))
    fireEvent.click(screen.getByRole('button', { name: '画面比例' }))
    // Every row leads with the shape its own tag names — width:height pairs
    // fitted to a 13-unit long edge — so the choice reads as a picture, not
    // only as a label.
    const ratioRows = screen.getAllByRole('menuitem')
    expect(ratioRows.map(item => item.textContent)).toEqual(['1:1', '3:4', '9:16', '4:3', '16:9'])
    expect(ratioRows.map(item => [
      item.querySelector('rect')?.getAttribute('width'),
      item.querySelector('rect')?.getAttribute('height'),
    ])).toEqual([
      ['13', '13'], ['9.75', '13'], ['7.3125', '13'], ['13', '9.75'], ['13', '7.3125'],
    ])
    fireEvent.click(screen.getByRole('menuitem', { name: '4:3' }))
    expect(store.getState().aspectRatio).toBe('4:3')
    fireEvent.click(screen.getByRole('button', { name: '生成张数' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent))
      .toEqual(['1 张', '2 张', '4 张', '6 张', '8 张'])
    fireEvent.click(screen.getByRole('menuitem', { name: '8 张' }))
    expect(store.getState().variants).toBe(8)
    // Model names, never a vendor variant id.
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent))
      .toEqual([
        'GPT Image 2.5', 'GPT Image 2.5 Sunburst', 'GPT Image 2.6',
        'GPT Image 2.6 Sunburst', 'Nano Banana 2.1', 'Nano Banana 3', '同时出参考 · +5',
      ])
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['标准'])
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['标准'])
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Nano Banana 3' }))
    expect(store.getState().model).toEqual({ model: 'nano-banana-3', quality: 'hd', size: '2K' })
    expect(screen.getByRole('button', { name: '清晰度' }).textContent).toBe('高清 2K')
    expect(screen.queryByRole('button', { name: '背景' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['高清 2K', '高清 4K'])
    fireEvent.click(screen.getByRole('menuitem', { name: '高清 4K' }))
    expect(store.getState().model).toEqual({ model: 'nano-banana-3', quality: 'hd', size: '4K' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '高清 2K' }))
    expect(store.getState().model).toEqual({ model: 'nano-banana-3', quality: 'hd', size: '2K' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6' }))
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6 Sunburst' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['高清 2K', '高清 4K'])
    fireEvent.click(screen.getByRole('menuitem', { name: '高清 4K' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Nano Banana 2.1' }))
    expect(store.getState().model).toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '4K' })
    expect(document.querySelector('[class*="referenceBadge"]')?.textContent).toBe('+5')
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['高清 2K', '高清 4K'])
    fireEvent.click(screen.getByRole('menuitem', { name: '高清 2K' }))
    expect(store.getState().model).toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '2K' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6 Sunburst' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '高清 4K' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const sunburstRow = screen.getByRole('menuitem', { name: 'GPT Image 2.6 Sunburst' })
    hoverMenuRow(sunburstRow)
    expect(screen.getAllByRole('menuitem', { name: /^(自动|低|中|高)$/ }).map(item => item.textContent))
      .toEqual(['自动', '低', '中', '高'])
    fireEvent.click(screen.getByRole('menuitem', { name: '高' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K', effort: 'high' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(document.querySelector('[class*="referenceBadge"]')?.textContent).toBe('+5')
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getByRole('button', { name: '清晰度' }).textContent).toContain('标准')
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['标准'])
    expect(screen.queryByRole('menuitem', { name: '高清 1K' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5 Sunburst' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['高清 2K', '高清 4K'])
    expect(screen.queryByRole('menuitem', { name: '高清 1K' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6 Sunburst' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K', effort: 'high' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['高清 2K', '高清 4K'])
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6 Sunburst' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K' })
    fireEvent.click(screen.getByRole('button', { name: '生成模板' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /电商详情页/ }))
    expect(store.getState().templateId).toBe('tpl-ecommerce')
    expect(setDraft).toHaveBeenCalledWith('用这张商品图生成一张可上架的电商详情长图，从上到下分四屏：首屏主视觉、三项核心卖点、产品细节特写、使用场景，四屏各有独立标题和配图。')
    fireEvent.click(screen.getByRole('button', { name: '生成模板' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '历史' }))
    expect(store.getState().historyOpen).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '退出生成图片模式' }))
    expect(screen.getByRole('button', { name: '打开生成图片模式' })).toBeTruthy()
    expect(setPlaceholder).toHaveBeenCalledWith(null)
    fireEvent.click(screen.getByRole('button', { name: '打开生成图片模式' }))
    await expect(interceptor?.(send({ text: '一只猫', draftText: '一只猫', references: [], attachmentIds: [] })))
      .resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenCalledWith({
      prompt: '一只猫',
      draftText: '一只猫',
      references: [],
      imageIds: [],
      model: { model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K' },
      includeReferenceModels: true,
      referenceModels: null,
      aspectRatio: '4:3',
      variants: 8,
      inspiration: { id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页' },
    })
    // Subjects follow the chip's own focus and template.
    expect(setSubjectBlock).toHaveBeenCalledWith(undefined)
    // One accepted run retires the template track for the rest of the session.
    expect(store.getState().generated).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const refs = screen.getByRole('menuitem', { name: '同时出参考 · +5' })
    hoverMenuRow(refs)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Nano Banana Fast' }))
    expect(store.getState().referenceModels).not.toContain('nano-banana-fast')
    expect(document.querySelector('[class*="referenceBadge"]')?.textContent).toBe('+4')
    for (const label of ['GPT Image 2.5', 'Nano Banana 2 Lite', 'Nano Banana 2.1', 'Nano Banana 3']) {
      hoverMenuRow(refs)
      fireEvent.click(within(screen.getAllByRole('menu').at(-1) as HTMLElement).getByRole('menuitem', { name: label }))
    }
    expect(store.getState().referenceModels).toEqual([])
    expect(store.getState().includeReferenceModels).toBe(false)
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('closes each segment menu on Escape and on a second click of its own segment', () => {
    const store = makeStore('chip-menus')
    render(<Image2Chip {...chipProps({
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      setPresentation: vi.fn(),
      registerSubmitInterceptor: () => () => undefined,
      releaseDraftAttachment: vi.fn(),
      submit: vi.fn(),
      t,
    })} />)

    const template = screen.getByRole('button', { name: '生成模板' })
    fireEvent.click(template)
    expect(template.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(template)
    expect(template.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(template)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(template.getAttribute('aria-expanded')).toBe('false')

    const variants = screen.getByRole('button', { name: '生成张数' })
    fireEvent.click(variants)
    expect(variants.getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(variants.getAttribute('aria-expanded')).toBe('false')
  })

  it('declines Send while inactive', async () => {
    const store = makeStore('chip-idle')
    const setSubjectBlock = vi.fn()
    let interceptor: ComposerSubmitInterceptor | undefined
    render(<Image2Chip {...chipProps({
      useStore: store.useStore,
      actions: store.actions,
      useToolFocus: makeFocus(false),
      setPresentation: vi.fn(),
      registerSubmitInterceptor: (fn) => {
        interceptor = fn
        return () => undefined
      },
      releaseDraftAttachment: vi.fn(),
      setSubjectBlock,
      submit: vi.fn(),
      t,
    })} />)
    await expect(interceptor?.(send({ text: 'x', attachmentIds: [] }))).resolves.toBeNull()
    // Out of Image2, subjects have nobody to compile them.
    expect(setSubjectBlock).toHaveBeenCalledWith('inactive')
  })
})

describe('Image2Dock', () => {
  it('prefills a template prompt and restores history without sending', async () => {
    const store = makeStore('dock-history')
    store.actions.setHistoryOpen(true)
    const setDraft = vi.fn()
    const attachImages = vi.fn(async (_refs: readonly ImageAttachmentRef[]) => undefined)
    const item: Image2HistoryItem = {
      jobId: '00000000-0000-4000-8000-000000000001' as Image2JobId,
      createdAt: 1,
      sessionId: 's1' as Image2HistoryItem['sessionId'],
      prompt: '历史提示',
      generationPrompt: '历史提示',
      model: { model: 'nano-banana-2.1', quality: 'standard' },
      aspectRatio: '1:1',
      variants: 2,
      includeReferenceModels: true,
      snapshot: {
        ...snapshot,
        referenceModels: ([
          'gpt-image-2', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2',
        ] as const).map((model, index) => ({
          model,
          status: 'succeeded' as const,
          image: {
            attachmentId: `sha256:history-reference-${String(index)}` as ImageAttachmentRef['attachmentId'],
            mediaType: 'image/png' as const, bytes: 3, width: 64, height: 64,
          },
        })),
      },
      references: [{
        attachmentId: 'sha256:ref' as ImageAttachmentRef['attachmentId'],
        mediaType: 'image/png', bytes: 3, width: 64, height: 64,
      }],
      favorite: false,
    }
    const reedit = vi.fn((
      jobId: Image2JobId,
      options?: { readonly replace?: boolean },
    ) => refillImage2Composer(jobId, {
      loadItem: async () => item,
      readComposer: () => ({ draft: '', attachmentIds: [], toolFocus: 'image2' }),
      clearComposer: () => undefined,
      setDraft,
      restore: store.actions.restore,
      attachReference: async (ref) => { await attachImages([ref]) },
      focus: () => undefined,
      templateAvailable: () => false,
      subjectNamed: () => undefined,
      notify: () => undefined,
    }, options))
    render(<Image2Dock {...dockProps(store, {
      inputActions: { ...inputActions, setDraft },
      listHistory: async () => [item],
      attachImages,
      reedit,
    })} />)
    fireEvent.click(screen.getByRole('button', { name: '电商详情页' }))
    expect(setDraft).toHaveBeenCalledWith('用这张商品图生成一张可上架的电商详情长图，从上到下分四屏：首屏主视觉、三项核心卖点、产品细节特写、使用场景，四屏各有独立标题和配图。')
    await waitFor(() => { expect(screen.getByText('历史提示')).toBeTruthy() })
    const referenceRegions = document.querySelectorAll('[data-image2-reference-models]')
    expect(referenceRegions).toHaveLength(1)
    expect(referenceRegions[0]?.querySelectorAll('[data-image2-reference-model]')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: '复用参数' }))
    await waitFor(() => { expect(setDraft).toHaveBeenCalledWith('历史提示') })
    expect(attachImages).toHaveBeenCalledWith(item.references)
    expect(reedit).toHaveBeenCalledWith(item.jobId)
    expect(store.getState()).toMatchObject({
      aspectRatio: '1:1', variants: 2, includeReferenceModels: true, templateId: null, historyOpen: false,
      model: { model: 'nano-banana-2.1', quality: 'hd', size: '2K' },
    })
  })

  it('asks before history reuse replaces an occupied composer, and cancel leaves it', async () => {
    const store = makeStore('dock-reedit-confirm')
    store.actions.setHistoryOpen(true)
    const reedit = vi.fn()
      .mockResolvedValueOnce({ kind: 'needs-confirm' })
      .mockResolvedValueOnce({ kind: 'needs-confirm' })
      .mockResolvedValueOnce({ kind: 'filled', skippedReferences: 0 })
    const item: Image2HistoryItem = {
      jobId: '00000000-0000-4000-8000-000000000002' as Image2JobId,
      createdAt: 1,
      sessionId: 's1' as Image2HistoryItem['sessionId'],
      prompt: '占着',
      generationPrompt: '编译后',
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '1:1',
      variants: 1,
      snapshot,
      references: [],
      favorite: false,
    }
    render(<Image2Dock {...dockProps(store, {
      listHistory: async () => [item],
      reedit,
    })} />)
    await waitFor(() => { expect(screen.getByRole('button', { name: '复用参数' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '复用参数' }))
    await screen.findByRole('button', { name: '替换当前输入' })
    expect(store.getState().historyOpen).toBe(true)
    fireEvent.click(document.querySelector('[data-image2-reedit-cancel]') as HTMLButtonElement)
    await waitFor(() => { expect(document.querySelector('[data-image2-reedit-replace]')).toBeNull() })
    expect(reedit).toHaveBeenCalledTimes(1)
    expect(store.getState().historyOpen).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '复用参数' }))
    fireEvent.click(await screen.findByRole('button', { name: '替换当前输入' }))
    await waitFor(() => { expect(reedit).toHaveBeenLastCalledWith(item.jobId, { replace: true }) })
    await waitFor(() => { expect(store.getState().historyOpen).toBe(false) })
  })
})

describe('Image2Dock template track lifecycle', () => {
  /** Render a dock whose subject-history read settles only when the test says so. */
  const renderLateSubjectRead = () => {
    let settlePicks: ((picks: readonly Image2HistoryPick[]) => void) | undefined
    let failPicks: ((reason: unknown) => void) | undefined
    const pending = new Promise<readonly Image2HistoryPick[]>((resolve, reject) => {
      settlePicks = resolve
      failPicks = reject
    })
    const store = makeStore('dock-subject-panel')
    const propsFor = (panelOpen: boolean): Image2DockProps => dockProps(store, {
      useSubjectPanel: bindSnapshotSelector(createSnapshotStore<boolean>(panelOpen)),
      listSubjectHistory: () => pending,
    })
    const { rerender } = render(<Image2Dock {...propsFor(true)} />)
    // The panel closes before the read answers, so the effect's cleanup flips
    // `live` and neither settle arm may write state.
    rerender(<Image2Dock {...propsFor(false)} />)
    return { settlePicks, failPicks }
  }

  it('drops a subject-history read that resolves after the panel closed', async () => {
    const { settlePicks } = renderLateSubjectRead()
    settlePicks?.([])
    await waitFor(() => { expect(screen.queryByText('暂无历史')).toBeNull() })
  })

  it('drops a subject-history read that rejects after the panel closed', async () => {
    const { failPicks } = renderLateSubjectRead()
    failPicks?.(new Error('late read'))
    await waitFor(() => { expect(screen.queryByText('暂无历史')).toBeNull() })
  })

  it('retires the track after the first generation and still opens history', async () => {
    const store = makeStore('dock-generated')
    store.actions.markGenerated()
    store.actions.setHistoryOpen(true)
    render(<Image2Dock {...dockProps(store)} />)
    expect(screen.queryByRole('button', { name: '电商详情页' })).toBeNull()
    await waitFor(() => { expect(screen.getByText('暂无历史')).toBeTruthy() })
  })

  it('never shows the track in an already-ongoing session, even on the first Image2 use', () => {
    // An ongoing Session already offers templates from the chip's own menu;
    // the dock's onboarding track is reserved for a blank Session's first message.
    const store = makeStore('dock-ongoing')
    const { container } = render(<Image2Dock {...dockProps(store, { session: dockSession(false) })} />)
    expect(screen.queryByRole('button', { name: '电商详情页' })).toBeNull()
    // The retired track reserves no row above the composer either.
    expect(container.querySelector('[data-session="s1"]')?.getAttribute('data-collapsed')).toBe('true')
  })
})

describe('Image2Dock template management', () => {
  it('collapses the template track for layer splitting and restores it on exit', () => {
    const store = makeStore('dock-layer-template')
    render(<Image2Dock {...dockProps(store)} />)
    const dock = document.querySelector('[data-session="s1"]') as HTMLElement
    expect(dock.getAttribute('data-collapsed')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '拆分图层' }))
    expect(store.getState().templateId).toBe('tpl-split-layers')
    expect(dock.getAttribute('data-collapsed')).toBe('true')
    expect(screen.queryByRole('group', { name: '生成模板' })).toBeNull()

    act(() => { store.actions.setTemplateId(null) })
    expect(dock.getAttribute('data-collapsed')).toBeNull()
    expect(screen.getByRole('group', { name: '生成模板' })).toBeTruthy()
  })

  it('reads the Host templates when the composer takes focus, and shows the saved ones in the track', async () => {
    const store = makeStore('dock-templates')
    const refreshTemplates = vi.fn(async () => undefined)
    render(<Image2Dock {...dockProps(store, {
      refreshTemplates,
      useSavedTemplates: makeSavedTemplates({
        items: [{ id: 's1' as Image2SavedTemplateId, createdAt: 1, title: '我的模板', prompt: '我的提示词' }],
        order: ['s1'],
      }),
    })} />)
    await waitFor(() => { expect(refreshTemplates).toHaveBeenCalled() })
    const cards = screen.getByRole('group', { name: '生成模板' }).querySelectorAll('[data-image2-template-card]')
    expect([...cards].slice(0, 3).map(card => card.getAttribute('data-image2-template-card'))).toEqual([
      'tpl-split-layers', 'tpl-transparent', 'tpl-miniso-logo',
    ])
    expect([...cards].some(card => card.getAttribute('data-image2-template-card') === 's1')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '我的模板' }))
    expect(store.getState().templateId).toBe('s1')
  })

  it('stores an arrangement dragged in the track and re-reads it', async () => {
    const store = makeStore('dock-arrange')
    const setTemplateOrder = vi.fn(async (_ids: readonly string[]) => undefined)
    const refreshTemplates = vi.fn(async () => undefined)
    render(<Image2Dock {...dockProps(store, { setTemplateOrder, refreshTemplates })} />)
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData: vi.fn(), getData: () => '' }
    const first = screen.getByRole('button', { name: '电商详情页' })
    const second = screen.getByRole('button', { name: '透明背景' })
    fireEvent.dragStart(second, { dataTransfer })
    fireEvent.dragOver(first, { dataTransfer })
    fireEvent.drop(first, { dataTransfer })
    await waitFor(() => { expect(setTemplateOrder).toHaveBeenCalled() })
    expect(setTemplateOrder.mock.calls[0]?.[0].slice(0, 3))
      .toEqual(['tpl-split-layers', 'tpl-miniso-logo', 'tpl-transparent'])
  })

  it('opens the manage dialog from the track and closes it again', async () => {
    const store = makeStore('dock-manage')
    render(<Image2Dock {...dockProps(store)} />)
    fireEvent.click(screen.getByRole('button', { name: '管理模板' }))
    expect(store.getState().templatesOpen).toBe(true)
    await waitFor(() => { expect(screen.getByText('管理灵感模板')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '关闭管理模板' }))
    expect(store.getState().templatesOpen).toBe(false)
  })

  it('opens the history dialog from the track heading', async () => {
    const store = makeStore('dock-history-heading')
    render(<Image2Dock {...dockProps(store)} />)
    fireEvent.click(screen.getByRole('button', { name: '生图历史' }))
    expect(store.getState().historyOpen).toBe(true)
    await waitFor(() => { expect(screen.getByText('暂无历史')).toBeTruthy() })
  })

  it('offers this Session\'s own pictures in the subject panel', async () => {
    const store = makeStore('dock-subject-picks')
    const listSubjectHistory = vi.fn(async () => [{
      ref: snapshot.slots[0]?.image as ImageAttachmentRef,
      prompt: '一只猫',
    }])
    render(<Image2Dock {...dockProps(store, {
      useSubjectPanel: bindSnapshotSelector(createSnapshotStore<boolean>(true)),
      listSubjectHistory,
    })} />)
    await waitFor(() => { expect(listSubjectHistory).toHaveBeenCalled() })
  })

  it('keeps the track when the Host template read fails, and says so when subject picks cannot be read', async () => {
    const store = makeStore('dock-template-failure')
    const listSubjectHistory = vi.fn(async () => { throw new Error('history down') })
    render(<Image2Dock {...dockProps(store, {
      refreshTemplates: vi.fn(async () => { throw new Error('templates down') }),
      useSubjectPanel: bindSnapshotSelector(createSnapshotStore<boolean>(true)),
      listSubjectHistory,
    })} />)
    await waitFor(() => { expect(listSubjectHistory).toHaveBeenCalled() })
    expect(screen.getByRole('button', { name: '电商详情页' })).toBeTruthy()
  })
})

describe('StructuredAttachments', () => {
  it('tracks each template’s image roles in both slots', async () => {
    const store = makeStore('structured-labels')
    render(<StructuredAttachments {...structuredProps(store)} />)
    for (const [id, first, second] of [
      ['tpl-design-to-photo', '目标设计稿', '同款实拍参考'],
      ['tpl-replace-product', '产品图', '场景参考图'],
      ['tpl-ref-gen', '产品图', '灵感参考图'],
    ] as const) {
      store.actions.setTemplateId(id)
      await waitFor(() => { expect(screen.getByRole('button', { name: first })).toBeTruthy() })
      expect(screen.getByRole('button', { name: second }).hasAttribute('disabled')).toBe(true)
    }
  })

  it('keeps slot 1 disabled until slot 0 is filled', () => {
    const onAddFiles = vi.fn()
    render(<StructuredAttachments {...structuredProps(makeStore('structured-test'), { onAddFiles })} />)
    expect(screen.getByRole('button', { name: '参考图' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: '产品图' }).hasAttribute('disabled')).toBe(false)
  })
})

describe('Image2JobNode', () => {
  function jobNode(
    over: Partial<Image2JobNodeProps>,
    status: 'running' | 'completed',
  ): Image2JobNodeProps {
    return jobNodeProps({
      jobId: 'job-1', prompt: '一只猫', aspectRatio: '9:16', variants: 1, snapshot, status,
    }, over)
  }

  it('offers no stop while a job runs — a soft stop the vendor ignores is worse than none', async () => {
    render(<Image2JobNode {...jobNode({}, 'running')} />)
    expect(screen.queryByRole('button', { name: '停止' })).toBeNull()
    expect(screen.queryByRole('button', { name: '重新生成' })).toBeNull()
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })
  })

  it('re-runs a committed slot in place without a batch action', async () => {
    const retrySlot = vi.fn(async () => undefined)
    render(<Image2JobNode {...jobNode({ retrySlot }, 'completed')} />)
    expect(screen.queryByRole('button', { name: '重新生成' })).toBeNull()
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '重新生成第 1 张' }))
    expect(retrySlot).toHaveBeenCalledWith('job-1', 0)
  })

  it('shows a refused in-place action and clears it on the next attempt', async () => {
    const retrySlot = vi.fn<(jobId: string, index: number) => Promise<void>>()
      .mockRejectedValueOnce(new Error('这组图的记录已被删除，无法重试或重新生成'))
      .mockResolvedValueOnce(undefined)
    render(<Image2JobNode {...jobNode({ retrySlot }, 'completed')} />)
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '重新生成第 1 张' }))
    expect((await screen.findByRole('alert')).textContent).toBe('这组图的记录已被删除，无法重试或重新生成')
    fireEvent.click(screen.getByRole('button', { name: '重新生成第 1 张' }))
    await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
  })

  it('saves this run as an inspiration template, carrying its model and ratio', async () => {
    const saveTemplate = vi.fn(async () => undefined)
    render(<Image2JobNode {...jobNode({ saveTemplate }, 'completed')} />)
    fireEvent.click(screen.getByRole('button', { name: '存为灵感模板' }))
    const name = await screen.findByLabelText('模板名称')
    fireEvent.change(name, { target: { value: '猫片' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(saveTemplate).toHaveBeenCalledWith({
        title: '猫片',
        prompt: '一只猫',
        model: { model: 'gpt-image-2.5', quality: 'standard' },
        aspectRatio: '9:16',
        thumbnail: snapshot.slots[0]?.image,
      })
    })
  })

  it('saves no ratio when this build no longer offers the recorded tag', async () => {
    const saveTemplate = vi.fn(async () => undefined)
    const base = jobNode({ saveTemplate }, 'completed')
    render(<Image2JobNode {...{
      ...base,
      node: {
        ...base.node,
        // A run recorded under a ratio since dropped still replays; the
        // template saved off it must not ask for a ratio this build cannot send.
        data: { ...base.node.data, aspectRatio: '2:3' },
      },
    }} />)
    fireEvent.click(screen.getByRole('button', { name: '存为灵感模板' }))
    const name = await screen.findByLabelText('模板名称')
    fireEvent.change(name, { target: { value: '旧比例' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(saveTemplate).toHaveBeenCalledWith({
        title: '旧比例',
        prompt: '一只猫',
        model: { model: 'gpt-image-2.5', quality: 'standard' },
        thumbnail: snapshot.slots[0]?.image,
      })
    })
  })
})

describe('Image2UsePrompt', () => {
  it('writes the prompt into the composer and activates Image2 without attaching', () => {
    const store = makeStore('handoff')
    const setDraft = vi.fn()
    const setFocus = vi.fn()
    render(<Image2UsePrompt {...{
      ...standard,
      prompt: '反推提示',
      inputActions: { ...inputActions, setDraft },
      useStore: store.useStore,
      actions: store.actions,
      setFocus,
      t,
    }} />)
    fireEvent.click(screen.getByRole('button', { name: '用它生图' }))
    expect(setDraft).toHaveBeenCalledWith('反推提示')
    expect(setFocus).toHaveBeenCalledTimes(1)
  })
})

/** A focus-hook over one value the test flips between renders. */
function focusOf(value: string | null): SnapshotSelectorHook<string | null> {
  return <S,>(select: (id: string | null) => S): S => select(value)
}

/** The seats one chip render supplies beyond its own store, Send seam, and spies. */
type ChipProps = Pick<Image2ChipProps,
  'useStore' | 'actions' | 'setPresentation' | 'registerSubmitInterceptor' | 'releaseDraftAttachment' | 'submit' | 't'
> & Partial<Image2ChipProps>

function chipProps(over: ChipProps): Image2ChipProps {
  return {
    ...standard,
    pickAttachments: () => undefined,
    useToolFocus: makeFocus(true),
    useToolRoster: bindSnapshotSelector(createSnapshotStore<readonly ComposerTool[]>(TOOLS)),
    registerActivation: () => () => undefined,
    setFocus: () => undefined,
    setPlaceholder: () => undefined,
    setSubjectBlock: () => undefined,
    dropSubjectsOfImage: () => undefined,
    endSubjectSend: () => undefined,
    imageAttachmentIds: ids => ids,
    splitLayerDraft: async () => ({ ok: true }),
    useSavedTemplates: makeSavedTemplates(),
    useModelStatus: bindSnapshotSelector(createSnapshotStore<GrsaiModelStatusSnapshot | null>(null)),
    loadImage: async () => 'blob:card',
    ...over,
  }
}

describe('Image2Chip intercept branches', () => {
  it('prefills the default layer instruction when the layer inspiration template is applied', () => {
    const store = makeStore('layer-template-clears-prompt')
    const setDraft = vi.fn()
    render(<Image2Chip {...chipProps({
      ...store,
      inputActions: { ...inputActions, setDraft },
      setPresentation: vi.fn(),
      registerSubmitInterceptor: () => () => undefined,
      releaseDraftAttachment: vi.fn(),
      submit: vi.fn(),
      t,
    })} />)
    fireEvent.click(screen.getByRole('button', { name: '生成模板' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /拆分图层/ }))
    expect(store.getState().templateId).toBe('tpl-split-layers')
    expect(setDraft).toHaveBeenCalledExactlyOnceWith(IMAGE2_LAYER_SPLIT_INSTRUCTION)
  })

  it('submits the layer template with the composer instruction and hides generation parameters', async () => {
    const store = makeStore('layer-template-send')
    store.actions.setTemplateId('tpl-split-layers')
    const draftId = 'layer-source' as DraftAttachmentId
    const setDraft = vi.fn()
    const releaseDraftAttachment = vi.fn()
    const splitLayerDraft = vi.fn(async () => ({ ok: true as const }))
    const submit = vi.fn(async () => ({ ok: true as const }))
    const input = createSnapshotStore<InputState>({ ...INPUT_STATE, attachmentIds: [draftId] })
    let interceptor: ComposerSubmitInterceptor | undefined
    const setPlaceholder = vi.fn()
    const setPresentation = vi.fn()
    render(<Image2Chip {...chipProps({
      ...store,
      useInput: bindSnapshotSelector(input),
      inputActions: { ...inputActions, setDraft },
      setPresentation,
      setPlaceholder,
      releaseDraftAttachment,
      splitLayerDraft,
      submit,
      t,
      registerSubmitInterceptor: (fn) => { interceptor = fn; return () => undefined },
    })} />)

    expect(screen.getByRole('button', { name: '生成模板' }).textContent).toContain('拆分图层')
    expect(screen.queryByRole('button', { name: '模型' })).toBeNull()
    expect(screen.queryByRole('button', { name: '清晰度' })).toBeNull()
    expect(screen.queryByRole('button', { name: '画面比例' })).toBeNull()
    expect(screen.queryByRole('button', { name: '生成张数' })).toBeNull()
    expect(setPlaceholder).toHaveBeenCalledWith('写清要拆出哪些图层，然后发送')
    expect(setPresentation).toHaveBeenCalledWith({ kind: 'rail', maxImages: 1, requiresImage: true })
    await expect(interceptor?.(send({ text: '', draftText: '', attachmentIds: [draftId] }))).resolves.toEqual({
      kind: 'error', text: 'Image2：提示词不能为空',
    })
    expect(splitLayerDraft).not.toHaveBeenCalled()
    await expect(interceptor?.(send({
      text: IMAGE2_LAYER_SPLIT_INSTRUCTION, draftText: IMAGE2_LAYER_SPLIT_INSTRUCTION, attachmentIds: [],
    }))).resolves.toEqual({
      kind: 'error', text: 'Image2：拆分图层需要且只接受一张图片',
    })
    expect(splitLayerDraft).not.toHaveBeenCalled()

    await expect(interceptor?.(send({
      text: IMAGE2_LAYER_SPLIT_INSTRUCTION, draftText: IMAGE2_LAYER_SPLIT_INSTRUCTION, attachmentIds: [draftId],
    }))).resolves.toEqual({ kind: 'success' })
    expect(splitLayerDraft).toHaveBeenCalledExactlyOnceWith(draftId, IMAGE2_LAYER_SPLIT_INSTRUCTION)
    splitLayerDraft.mockClear()
    await expect(interceptor?.(send({
      text: '只把人物和标题拆开', draftText: '只把人物和标题拆开', attachmentIds: [draftId],
    }))).resolves.toEqual({ kind: 'success' })
    expect(splitLayerDraft).toHaveBeenCalledExactlyOnceWith(draftId, '只把人物和标题拆开')
    expect(submit).not.toHaveBeenCalled()
    expect(releaseDraftAttachment).toHaveBeenCalledTimes(2)
    expect(releaseDraftAttachment).toHaveBeenNthCalledWith(1, draftId)
    expect(releaseDraftAttachment).toHaveBeenNthCalledWith(2, draftId)
    expect(store.getState().generated).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '退出生成图片模式' }))
    expect(store.getState().templateId).toBeNull()
    expect(setDraft).toHaveBeenCalledWith('')
  })

  it('releases the sent draft when the image job is accepted and lets the next draft be edited', async () => {
    const store = makeStore('accepted-image2-send')
    const receipt = Promise.withResolvers<{ ok: true } | { ok: false; message: string }>()
    let interceptor: ComposerSubmitInterceptor | undefined
    const releaseDraftAttachment = vi.fn()
    const submit = vi.fn(() => receipt.promise)
    const view = render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment, submit, t,
      registerSubmitInterceptor: (fn) => { interceptor = fn; return () => {} },
    })} />)
    const shell = new SessionInputShell({
      actx: {} as never,
      composerFocus: () => ({ id: 'image2', direct: true }),
      commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
      defaultSink: async (text, attachmentIds, mode, signal, projection) => {
        const outcome = await interceptor?.(send({
          text, attachmentIds, mode, signal, draftText: projection?.draftText ?? text,
          references: projection?.references ?? [],
          ...(projection?.composerFocus === undefined ? {} : { composerFocus: projection.composerFocus }),
        }))
        return outcome ?? { kind: 'error', text: 'missing interceptor' }
      },
    })
    const image = 'sent-image' as DraftAttachmentId
    try {
      shell.setDraft('一只猫')
      shell.addAttachments([image])
      act(() => { shell.submit() })
      await vi.waitFor(() => { expect(submit).toHaveBeenCalledOnce() })
      expect(shell.snapshot).toMatchObject({ phase: 'sending', draft: '一只猫', attachmentIds: [image] })
      expect(releaseDraftAttachment).not.toHaveBeenCalled()

      await act(async () => { receipt.resolve({ ok: true }); await receipt.promise })
      await vi.waitFor(() => { expect(shell.snapshot.phase).toBe('plain') })
      expect(shell.snapshot).toMatchObject({ draft: '', attachmentIds: [] })
      expect(releaseDraftAttachment).toHaveBeenCalledExactlyOnceWith(image)
      shell.setDraft('下一组')
      expect(shell.snapshot.draft).toBe('下一组')
    } finally {
      receipt.resolve({ ok: false, message: 'test cleanup' })
      shell.dispose()
      view.unmount()
    }
  })

  it.each([null, 'image-to-prompt'])('declines an earlier %s Send when Image2 activates during reference encoding', async (initialFocus) => {
    const store = makeStore('captured-focus-send')
    const focus = createSnapshotStore<string | null>(initialFocus)
    const encoded = Promise.withResolvers<string>()
    let interceptor: ComposerSubmitInterceptor | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    const ordinary = vi.fn()
    const view = render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit, t,
      useToolFocus: bindSnapshotSelector(focus),
      registerSubmitInterceptor: (fn) => { interceptor = fn; return () => {} },
    })} />)
    const shell = new SessionInputShell({
      actx: {} as never,
      composerFocus: () => ({ id: focus.getSnapshot(), direct: focus.getSnapshot() === 'image2' }),
      promptToolFeature: () => focus.getSnapshot() === 'image-to-prompt' ? 'image_to_prompt' : undefined,
      inputTriggers: () => ({
        serializeReference: () => encoded.promise, track: vi.fn(),
        lexicon: { getSnapshot: () => new Map(), subscribe: () => () => {} },
      }) as never,
      commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
      defaultSink: async (text, attachmentIds, mode, signal, projection) => {
        const outcome = await interceptor?.(send({
          text, attachmentIds, mode, signal, draftText: projection?.draftText ?? text,
          references: projection?.references ?? [],
          ...(projection?.composerFocus === undefined ? {} : { composerFocus: projection.composerFocus }),
        }))
        if (outcome != null) return outcome
        ordinary(text, projection?.promptToolFeature)
        return { kind: 'success' }
      },
    })
    try {
      shell.setDraft('@ref')
      shell.insertReference({ source: 'reference', ref: 'reference-id', label: 'Reference', clipboardText: '@ref' },
        { start: 0, end: 4, draftRev: shell.snapshot.draftRev })
      shell.submit()
      act(() => { focus.set('image2') })
      encoded.resolve('serialized reference')
      await vi.waitFor(() => { expect(ordinary).toHaveBeenCalledOnce() })
      expect(ordinary).toHaveBeenCalledWith('serialized reference', initialFocus === null ? undefined : 'image_to_prompt')
      expect(submit).not.toHaveBeenCalled()
    } finally {
      shell.dispose()
      view.unmount()
    }
  })

  it('refuses a captured Image2 Send after exit and releases its subject send marks', async () => {
    const store = makeStore('captured-focus-exit')
    const focus = createSnapshotStore<string | null>('image2')
    let interceptor: ComposerSubmitInterceptor | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    const endSubjectSend = vi.fn()
    render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit, t, endSubjectSend,
      useToolFocus: bindSnapshotSelector(focus),
      registerSubmitInterceptor: (fn) => { interceptor = fn; return () => {} },
    })} />)
    act(() => { focus.set(null) })
    await expect(interceptor?.(send({ text: 'original', composerFocus: { id: 'image2', direct: true } })))
      .resolves.toEqual({ kind: 'error', text: zh['submit.error.modeChanged'] })
    expect(submit).not.toHaveBeenCalled()
    expect(endSubjectSend).toHaveBeenCalledWith([], false)
  })

  it('filters reference generation before the revocation effect clears the stored toggle', async () => {
    const store = makeStore('reference-revocation-send')
    store.actions.setIncludeReferenceModels(true)
    let interceptor: ComposerSubmitInterceptor | undefined
    let pending: ReturnType<ComposerSubmitInterceptor> | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    function Harness({ revoked }: { revoked: boolean }) {
      useLayoutEffect(() => {
        if (!revoked) return
        expect(store.getState().includeReferenceModels).toBe(true)
        pending = interceptor?.(send({ text: '撤权后立即发送' }))
      }, [revoked])
      return <Image2Chip {...chipProps({
        ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit, t,
        registerSubmitInterceptor: (fn) => { interceptor = fn; return () => {} },
        useProjection: () => revoked ? { 'image2.referenceModel': [] } : undefined,
      })} />
    }
    const view = render(<Harness revoked={false} />)
    view.rerender(<Harness revoked />)
    await act(async () => { await pending })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ includeReferenceModels: false }))
    expect(store.getState().includeReferenceModels).toBe(false)
  })

  it('clears stale reference selection on revocation or history restore and recovers after reauthorization', async () => {
    const store = makeStore('reference-entitlements')
    store.actions.setIncludeReferenceModels(true)
    let interceptor: ComposerSubmitInterceptor | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    let permitted: Readonly<Record<string, readonly string[]>> = { 'image2.referenceModel': [] }
    const props = chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit, t,
      useProjection: () => permitted,
      registerSubmitInterceptor: (fn) => { interceptor = fn; return () => {} },
    })
    const view = render(<Image2Chip {...props} />)
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    expect(screen.queryByRole('menuitem', { name: /同时出参考/ })).toBeNull()
    expect(store.getState().includeReferenceModels).toBe(false)
    expect(view.container.querySelector('[class*="referenceBadge"]')).toBeNull()
    await act(async () => { await interceptor?.(send({ text: '普通生图' })) })
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ includeReferenceModels: false }))

    act(() => { store.actions.restore({ ...store.getState(), includeReferenceModels: true }) })
    expect(store.getState().includeReferenceModels).toBe(false)
    permitted = { 'image2.referenceModel': ['gpt-image-2.6', 'nano-banana-2.1'] }
    view.rerender(<Image2Chip {...props} />)
    expect(store.getState().includeReferenceModels).toBe(false)
    fireEvent.click(screen.getByRole('menuitem', { name: '同时出参考 · +2' }))
    expect(store.getState().includeReferenceModels).toBe(true)
    expect(view.container.querySelector('[class*="referenceBadge"]')?.textContent).toBe('+2')
    await act(async () => { await interceptor?.(send({ text: '有参考生图' })) })
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ includeReferenceModels: true }))

    permitted = { 'image2.referenceModel': [] }
    view.rerender(<Image2Chip {...props} />)
    expect(screen.queryByRole('menuitem', { name: /同时出参考/ })).toBeNull()
    expect(store.getState().includeReferenceModels).toBe(false)
    await act(async () => { await interceptor?.(send({ text: '撤权后生图' })) })
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ includeReferenceModels: false }))
  })

  it('clears a retired reference selection without enabling other comparisons', () => {
    const store = makeStore('retired-reference-preference')
    store.actions.setReferenceModels(['gpt-image-2'])
    store.actions.setIncludeReferenceModels(true)
    render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => {},
    })} />)
    expect(store.getState().referenceModels).toEqual([])
    expect(store.getState().includeReferenceModels).toBe(false)
  })

  it('keeps choices saved for another primary when the last visible reference is cleared', async () => {
    const scope = 'reference-hidden-primary'
    const store = makeStore(scope)
    store.actions.setModel({ model: 'gpt-image-2.5', quality: 'standard' })
    store.actions.setIncludeReferenceModels(true)
    store.actions.setReferenceModels(['gpt-image-2.6', 'nano-banana-fast'])
    // The saved GPT Image 2.6 reference is hidden while that model is primary.
    let interceptor: ComposerSubmitInterceptor | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    render(<Image2Chip {...chipProps({
      useStore: store.useStore,
      actions: store.actions,
      setPresentation: vi.fn(),
      registerSubmitInterceptor: (fn) => { interceptor = fn; return () => undefined },
      releaseDraftAttachment: vi.fn(),
      submit,
      t,
    })} />)

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const visible = screen.getByRole('menuitem', { name: '同时出参考 · +1' })
    hoverMenuRow(visible)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Nano Banana Fast' }))

    expect(store.getState().referenceModels).toEqual(['gpt-image-2.6'])
    expect(store.getState().includeReferenceModels).toBe(true)
    const key = `dsh.image2.mode.v11.${scope}`
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({ referenceModels: ['gpt-image-2.6'] })
    await expect(interceptor?.(send({ text: '当前主模型不再出参考' }))).resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      includeReferenceModels: false,
      referenceModels: ['gpt-image-2.6'],
    }))

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    expect(store.getState().referenceModels).toEqual(['gpt-image-2.6'])
    expect(document.querySelector('[class*="referenceBadge"]')?.textContent).toBe('+1')

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const only = screen.getByRole('menuitem', { name: '同时出参考 · +1' })
    hoverMenuRow(only)
    fireEvent.click(within(screen.getAllByRole('menu').at(-1) as HTMLElement).getByRole('menuitem', { name: 'GPT Image 2.6' }))
    expect(store.getState().referenceModels).toEqual([])
    expect(store.getState().includeReferenceModels).toBe(false)
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({
      referenceModels: [], includeReferenceModels: false,
    })
    localStorage.removeItem(key)
  })

  it('lists GPT Image 2.6 as a reference for another model and hides it when 2.6 is selected', () => {
    const store = makeStore('reference-gpt-image-26')
    store.actions.setModel({ model: 'gpt-image-2.5', quality: 'standard' })
    render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => {},
    })} />)
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const forImage2 = screen.getByRole('menuitem', { name: /同时出参考/ })
    hoverMenuRow(forImage2)
    const names = within(screen.getAllByRole('menu').at(-1) as HTMLElement).getAllByRole('menuitem').map(item => item.textContent)
    expect(names).toContain('GPT Image 2.6')
    expect(names).not.toContain('GPT Image 2.5 Sunburst')
    const primary = screen.getAllByRole('menuitem', { name: 'GPT Image 2.6' })
      .find(item => item.querySelector('[class*="modelLabel"]') !== null)
    fireEvent.click(primary as HTMLElement)
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const for26 = screen.getByRole('menuitem', { name: /同时出参考/ })
    hoverMenuRow(for26)
    const ownNames = within(screen.getAllByRole('menu').at(-1) as HTMLElement).getAllByRole('menuitem').map(item => item.textContent)
    expect(ownNames).not.toContain('GPT Image 2.6')
    expect(ownNames).toContain('GPT Image 2.5')
  })

  it('offers Nano Banana 3 as a reference for another primary with 2K permission', () => {
    const store = makeStore('reference-primary-switch')
    store.actions.setReferenceModels(['nano-banana-3'])
    store.actions.setIncludeReferenceModels(true)
    let sizes = ['1K', '2K']
    const props = chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => {},
      useProjection: () => ({ 'image2.referenceModel': ['nano-banana-3'], 'image2.hdSize': sizes }),
    })
    const view = render(<Image2Chip {...props} />)
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const primary = screen.getByRole('menuitem', { name: 'Nano Banana 3' })
    hoverMenuRow(screen.getByRole('menuitem', { name: '同时出参考 · +1' }))
    expect(within(screen.getAllByRole('menu').at(-1) as HTMLElement).getByRole('menuitem', { name: 'Nano Banana 3' })).toBeTruthy()
    fireEvent.click(primary)
    expect(store.getState().model).toEqual({ model: 'nano-banana-3', quality: 'hd', size: '2K' })
    expect(store.getState().includeReferenceModels).toBe(false)
    expect(store.getState().referenceModels).toEqual(['nano-banana-3'])
    expect(view.container.querySelector('[class*="referenceBadge"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    expect(screen.queryByRole('menuitem', { name: /同时出参考/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.6' }))
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    expect(screen.getByRole('menuitem', { name: '同时出参考 · +1' })).toBeTruthy()
    expect(store.getState().includeReferenceModels).toBe(false)

    sizes = ['1K']
    view.rerender(<Image2Chip {...props} />)
    expect(screen.queryByRole('menuitem', { name: /同时出参考/ })).toBeNull()
    expect(store.getState().referenceModels).toEqual([])
  })

  it('sends the transparent template at 4K and restores the model and references after clearing it', async () => {
    const store = makeStore('transparent-template-entitlements')
    const ordinary = { model: 'gpt-image-2.6', quality: 'hd', size: '1K' } as const
    store.actions.setModel(ordinary)
    store.actions.setReferenceModels(['gpt-image-2.5'])
    store.actions.setIncludeReferenceModels(true)
    const setDraft = vi.fn()
    const useInput = bindSnapshotSelector(createSnapshotStore<InputState>({ ...INPUT_STATE, draft: '一顶红帽' }))
    const submit = vi.fn(async () => ({ ok: true as const }))
    let interceptor: ComposerSubmitInterceptor | undefined
    render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit, t, useInput,
      inputActions: { ...inputActions, setDraft },
      useProjection: () => ({
        'image2.model': ['gpt-image-2.5', 'gpt-image-2.6'],
        'image2.hdSize': ['1K'],
        'image2.referenceModel': ['gpt-image-2.5'],
      }),
      registerSubmitInterceptor: (next) => { interceptor = next; return () => {} },
    })} />)
    fireEvent.click(screen.getByRole('button', { name: '生成模板' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /透明背景/ }))
    expect(setDraft).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '关闭透明背景' })).toBeNull()
    expect(screen.getByRole('button', { name: '清晰度' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: '模型' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '画面比例' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '生成张数' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    expect(screen.queryByRole('menuitem', { name: /同时出参考/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'GPT Image 2.6' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Nano Banana 3' }))
    await expect(interceptor?.(send({ text: '一顶红帽', attachmentIds: ['ref-image' as DraftAttachmentId] })))
      .resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      prompt: '一顶红帽', imageIds: ['ref-image'],
      inspiration: { id: 'tpl-transparent', origin: 'builtin', name: '透明背景' },
      model: { model: 'nano-banana-3', quality: 'hd', size: '4K', background: 'transparent' },
      includeReferenceModels: false, referenceModels: null,
    }))

    fireEvent.click(screen.getByRole('button', { name: '退出生成图片模式' }))
    expect(store.getState()).toMatchObject({
      model: ordinary, templateId: null, includeReferenceModels: true, referenceModels: ['gpt-image-2.5'],
    })
    expect(screen.queryByRole('button', { name: '关闭透明背景' })).toBeNull()
  })

  it('keeps a clear control when transparency is set without the template', () => {
    const store = makeStore('transparent-without-template')
    store.actions.setModel({ model: 'gpt-image-2.6', quality: 'hd', size: '1K', background: 'transparent' })
    render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => undefined,
    })} />)
    expect(screen.getByRole('button', { name: '关闭透明背景' }).textContent).toBe('透明背景')
    fireEvent.click(screen.getByRole('button', { name: '关闭透明背景' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(screen.queryByRole('button', { name: '关闭透明背景' })).toBeNull()
  })

  it('switches to an entitled alternate model without changing the template size or background', () => {
    const store = makeStore('transparent-template-alt-model')
    store.actions.setTemplateId('tpl-transparent')
    render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => undefined,
      useProjection: () => ({
        'image2.model': ['gpt-image-2.5-sunburst', 'gpt-image-2.6-sunburst'],
        'image2.hdSize': ['2K', '4K'],
      }),
    })} />)
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    expect(screen.queryByRole('menuitem', { name: 'GPT Image 2.6 Sunburst' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5 Sunburst' }))
    expect(screen.queryByRole('button', { name: '关闭透明背景' })).toBeNull()
    expect(store.getState().model).toEqual({
      model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent', effort: 'high',
    })
  })

  it('moves a stored Flare selection to Sunburst and falls back when its size is disallowed', async () => {
    const kept = makeStore('flare-stored-4k')
    kept.actions.setModel({ model: 'gpt-image-2.6-flare', quality: 'hd', size: '4K', effort: 'high' })
    const keptView = render(<Image2Chip {...chipProps({
      ...kept, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => {},
    })} />)
    await waitFor(() => {
      expect(kept.getState().model).toEqual({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '4K', effort: 'high' })
    })
    keptView.unmount()

    const dropped = makeStore('flare-only-1k-entitlement')
    dropped.actions.setModel({ model: 'gpt-image-2.6-flare', quality: 'hd', size: '4K', effort: 'high' })
    render(<Image2Chip {...chipProps({
      ...dropped, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => {},
      useProjection: () => ({
        'image2.model': ['gpt-image-2.6', 'gpt-image-2.6-sunburst'],
        'image2.hdSize': ['1K'],
      }),
    })} />)
    await waitFor(() => {
      expect(dropped.getState().model).toEqual({ model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    })
  })

  it('selects a permitted Nano Banana 2.1 size for a 4K-only account', async () => {
    const store = makeStore('nano-four-k-only')
    store.actions.setModel({ model: 'gpt-image-2.5', quality: 'standard' })
    render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => {},
      useProjection: () => ({
        'image2.model': ['gpt-image-2.5', 'nano-banana-2.1'],
        'image2.hdSize': ['4K'],
      }),
    })} />)

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Nano Banana 2.1' }))

    await waitFor(() => {
      expect(store.getState().model).toEqual({ model: 'nano-banana-2.1', quality: 'hd', size: '4K' })
    })
  })

  it('does not apply Sunburst effort when no HD size is permitted', async () => {
    const store = makeStore('sunburst-no-hd-size')
    store.actions.setModel({ model: 'gpt-image-2.5', quality: 'standard' })
    render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      registerSubmitInterceptor: () => () => {},
      useProjection: () => ({
        'image2.model': ['gpt-image-2.5', 'gpt-image-2.6-sunburst'],
        'image2.hdSize': [],
      }),
    })} />)

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const sunburstRow = screen.getByRole('menuitem', { name: 'GPT Image 2.6 Sunburst' })
    expect((sunburstRow as HTMLButtonElement).disabled).toBe(false)
    hoverMenuRow(sunburstRow)
    fireEvent.click(screen.getByRole('menuitem', { name: '高' }))

    await waitFor(() => {
      expect(store.getState().model).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    })
  })

  it('shows vendor maintenance before generation and refreshes an unknown observation', async () => {
    const store = makeStore('maintenance-announcement')
    store.actions.setModel({ model: 'gpt-image-2.6-sunburst', quality: 'hd', size: '2K', effort: 'high' })
    const snapshot: GrsaiModelStatusSnapshot = {
      sourceUrl: 'https://grsai.ai/zh/dashboard/models', timeZone: 'Asia/Shanghai',
      dailyTimes: ['09:00', '13:00', '16:00'], checkedAt: Date.parse('2026-10-04T09:00:00+08:00'),
      unknown: false, nextCheckAt: Date.parse('2026-10-04T13:00:00+08:00'),
      models: [{ model: 'gpt-image-2.6-sunburst', status: 'maintenance', message: '维护中，模型正在修复' }],
    }
    const statusStore = createSnapshotStore<GrsaiModelStatusSnapshot | null>(null)
    const view = render(<Image2Chip {...chipProps({
      ...store, setPresentation: vi.fn(), registerSubmitInterceptor: () => () => {},
      releaseDraftAttachment: vi.fn(), submit: vi.fn(), t,
      useModelStatus: bindSnapshotSelector(statusStore),
    })} />)
    act(() => { statusStore.set(snapshot) })
    await waitFor(() => { expect(screen.getByRole('button', { name: '模型' }).textContent).toContain('维护中') })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const row = screen.getByRole('menuitem', { name: /GPT Image 2.6 Sunburst.*维护中/ })
    expect((row as HTMLButtonElement).disabled).toBe(true)
    expect(row.getAttribute('aria-haspopup')).toBeNull()
    expect(row.textContent).toBe('GPT Image 2.6 Sunburst🔧 维护中')
    expect(screen.queryByText(/最后同步：/)).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '查看供应商模型公告' })).toBeNull()
    expect(screen.queryByText('供应商未标维护')).toBeNull()
    // A republished observation that no longer trusts the vendor answer re-enables
    // the row: the picker must not block a model on a stale announcement.
    act(() => { statusStore.set({ ...snapshot, unknown: true }) })
    await waitFor(() => { expect(screen.getByRole('button', { name: '模型' }).textContent).toContain('状态未知') })
    const unknownRow = screen.getByRole('menuitem', { name: /GPT Image 2.6 Sunburst.*状态未知/ })
    expect((unknownRow as HTMLButtonElement).disabled).toBe(false)
    view.unmount()
  })

  it('rejects a blank prompt, structured dual-slot misses, Remote failures, and thrown errors', async () => {
    const store = makeStore('chip-errors')
    let interceptor: ComposerSubmitInterceptor | undefined
    const submit = vi.fn()
    const setPresentation = vi.fn()
    const setSubjectBlock = vi.fn()
    const imageAttachmentIds = vi.fn((ids: readonly DraftAttachmentId[]) => ids)
    const { unmount } = render(<Image2Chip {...chipProps({
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      setPresentation,
      setSubjectBlock,
      imageAttachmentIds,
      registerSubmitInterceptor: (fn) => {
        interceptor = fn
        return () => { interceptor = undefined }
      },
      releaseDraftAttachment: vi.fn(),
      submit,
      t,
    })} />)
    await waitFor(() => { expect(interceptor).toBeDefined() })
    imageAttachmentIds.mockReturnValueOnce([])
    await expect(interceptor?.(send({ text: '文件', attachmentIds: ['file' as DraftAttachmentId] }))).resolves.toEqual({
      kind: 'error', text: 'Image2：仅支持图片附件',
    })
    expect(submit).not.toHaveBeenCalled()
    await expect(interceptor?.(send({ text: '   ', attachmentIds: [] }))).resolves.toEqual({
      kind: 'error', text: 'Image2：提示词不能为空',
    })
    store.actions.setTemplateId('tpl-replace-product')
    await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'structured' }) })
    // A structured template refuses subjects outright, so the chip publishes
    // that refusal rather than merely turning candidates off.
    expect(setSubjectBlock).toHaveBeenCalledWith('structured')
    await expect(interceptor?.(send({ text: '结构化', attachmentIds: ['only-one' as DraftAttachmentId] }))).resolves.toEqual({
      kind: 'error', text: 'Image2：结构化模板需要恰好两张参考图',
    })
    store.actions.setTemplateId('tpl-scarf-fold')
    await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'rail', maxImages: 5 }) })
    await expect(interceptor?.(send({ text: '围巾', attachmentIds: [] }))).resolves.toEqual({
      kind: 'error', text: 'Image2：此模板需要至少 1 张参考图',
    })
    submit.mockResolvedValueOnce({ ok: true })
    await expect(interceptor?.(send({ text: '围巾', attachmentIds: ['d1' as DraftAttachmentId] }))).resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      imageIds: ['d1'],
      variants: 4,
    }))
    const submitArg = submit.mock.calls.at(-1)?.[0] as {
      imageIds: readonly string[]
      variants: number
      baseImages?: readonly { mediaType: string }[]
      edge: { mode: string; masters: Record<'fringe' | 'plain', readonly { mediaType: string }[]> }
    } | undefined
    // The scarf card sends both master sets and the edge choice; the composer
    // settles which set goes out. It defaults to the fringed set.
    expect(submitArg).not.toHaveProperty('baseImages')
    expect(submitArg?.edge.mode).toBe('fringe')
    expect(submitArg?.edge.masters.fringe).toEqual(image2Template('tpl-scarf-fold')?.baseImages)
    expect(submitArg?.edge.masters.plain).toHaveLength(4)
    expect(submitArg?.edge.masters.plain[0]).toEqual(expect.objectContaining({ mediaType: 'image/jpeg' }))
    // The edge menu shows only on a card carrying edge masters.
    fireEvent.click(screen.getByRole('button', { name: '围巾边缘' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '无流苏' }))
    expect(store.getState().edgeMode).toBe('plain')
    submit.mockResolvedValueOnce({ ok: true })
    await interceptor?.(send({ text: '围巾', attachmentIds: ['d2' as DraftAttachmentId] }))
    expect((submit.mock.calls.at(-1)?.[0] as typeof submitArg)?.edge.mode).toBe('plain')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '生成张数' }).disabled).toBe(true)
    submit.mockResolvedValueOnce({ ok: false, message: 'session-not-found' })
    store.actions.setTemplateId(null)
    await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'rail', maxImages: 6 }) })
    expect(screen.queryByRole('button', { name: '围巾边缘' })).toBeNull()
    await expect(interceptor?.(send({ text: '失败', attachmentIds: [] }))).resolves.toEqual({
      kind: 'error', text: 'session-not-found',
    })
    submit.mockRejectedValueOnce(new Error('vendor down'))
    await expect(interceptor?.(send({ text: '抛错', attachmentIds: [] }))).resolves.toEqual({
      kind: 'error', text: 'vendor down',
    })
    submit.mockRejectedValueOnce('boom')
    await expect(interceptor?.(send({ text: '字符串', attachmentIds: [] }))).resolves.toEqual({
      kind: 'error', text: 'boom',
    })
    submit.mockResolvedValueOnce({ ok: true })
    const releaseDraftAttachment = vi.fn()
    unmount()
    let second: typeof interceptor
    const setPresentationAfter = vi.fn()
    const view = render(<Image2Chip {...chipProps({
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      setPresentation: setPresentationAfter,
      registerSubmitInterceptor: (fn) => {
        second = fn
        return () => undefined
      },
      releaseDraftAttachment,
      submit,
      t,
    })} />)
    await expect(second?.(send({ text: '带图', draftText: '带图', references: [], attachmentIds: ['d1' as DraftAttachmentId] })))
      .resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      prompt: '带图', draftText: '带图', references: [], imageIds: ['d1'],
    }))
    expect(releaseDraftAttachment).toHaveBeenCalledWith('d1')
    view.unmount()
    expect(setPresentationAfter).toHaveBeenCalledWith({ kind: 'rail' })
  })

  it('uses the template prompt when Send text is empty and switches to structured presentation', async () => {
    const store = makeStore('chip-template')
    store.actions.setTemplateId('tpl-ecommerce')
    let interceptor: ComposerSubmitInterceptor | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    const setPresentation = vi.fn()
    render(<Image2Chip {...chipProps({
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      setPresentation,
      registerSubmitInterceptor: (fn) => {
        interceptor = fn
        return () => undefined
      },
      releaseDraftAttachment: vi.fn(),
      submit,
      t,
    })} />)
    await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'rail', maxImages: 6 }) })
    store.actions.setTemplateId('tpl-replace-product')
    await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'structured' }) })
    await expect(interceptor?.(send({ text: '  ', attachmentIds: ['a' as DraftAttachmentId, 'b' as DraftAttachmentId] }))).resolves.toEqual({ kind: 'success' })
    // A template-filled draft carries no chips of its own: the prompt is the
    // template text and the reference list is empty.
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      references: [],
      prompt: '参考图1是产品图，参考图2是场景参考图。使用参考图2作为最终画面的背景、构图、机位、视角、光线、色调和画幅。将参考图1中的产品完整替换到参考图2里原本对应的产品位置，只替换产品本身，不改变参考图2的背景、空间结构、人物姿态、道具关系和整体构图。保持产品外观、材质、颜色、logo和关键细节准确，边缘融合自然，阴影、透视、接触关系与参考图2一致，输出真实商业摄影质感。',
    }))
  })
})

describe('Image2Dock controls and history actions', () => {
  it('hides while inactive and drives ratio, variants, favorite, delete, and as-reference', async () => {
    const store = makeStore('dock-controls')
    const { rerender } = render(<Image2Dock {...dockProps(store, { useToolFocus: makeFocus(false) })} />)
    expect(screen.queryByRole('list')).toBeNull()
    rerender(<Image2Dock {...dockProps(store, {
      listHistory: async () => { throw new Error('history down') },
    })} />)
    fireEvent.click(screen.getByRole('button', { name: '电商详情页' }))
    expect(store.getState().templateId).toBe('tpl-ecommerce')
    store.actions.setHistoryOpen(true)
    await waitFor(() => { expect(screen.getByText('history down')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(store.getState().historyOpen).toBe(false)

    const setFavorite = vi.fn(async () => undefined)
    const deleteJob = vi.fn(async () => undefined)
    const attachImages = vi.fn(async (_refs: readonly ImageAttachmentRef[]) => undefined)
    const item: Image2HistoryItem = {
      jobId: '00000000-0000-4000-8000-000000000002' as Image2JobId,
      createdAt: 2,
      sessionId: 's1' as Image2HistoryItem['sessionId'],
      prompt: '再生成',
      generationPrompt: '再生成',
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' },
      aspectRatio: '16:9',
      variants: 4,
      snapshot,
      references: [snapshot.slots[0]?.image as ImageAttachmentRef],
      favorite: true,
    }
    store.actions.setHistoryOpen(true)
    const reedit = (
      jobId: Image2JobId,
      options?: { readonly replace?: boolean },
    ) => refillImage2Composer(jobId, {
      loadItem: async () => item,
      readComposer: () => ({ draft: '', attachmentIds: [], toolFocus: 'image2' }),
      clearComposer: () => undefined,
      setDraft: () => undefined,
      restore: store.actions.restore,
      attachReference: async (ref) => { await attachImages([ref]) },
      focus: () => undefined,
      templateAvailable: () => false,
      subjectNamed: () => undefined,
      notify: () => undefined,
    }, options)
    rerender(<Image2Dock {...dockProps(store, {
      listHistory: async () => [item],
      setFavorite,
      deleteJob,
      attachImages,
      reedit,
    })} />)
    await waitFor(() => { expect(screen.getByText('再生成')).toBeTruthy() })
    store.actions.setAspectRatio('4:3')
    store.actions.setVariants(6)
    expect(store.getState().aspectRatio).toBe('4:3')
    expect(store.getState().variants).toBe(6)
    fireEvent.click(screen.getByRole('button', { name: '取消收藏' }))
    await waitFor(() => { expect(setFavorite).toHaveBeenCalledWith(item.jobId, false) })
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    // Deleting a run asks first: the row is one click away from the wrong one.
    expect(deleteJob).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    await waitFor(() => { expect(deleteJob).toHaveBeenCalledWith(item.jobId) })
    fireEvent.click(screen.getByRole('button', { name: '复用参数' }))
    await waitFor(() => { expect(store.getState().aspectRatio).toBe('16:9') })
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' })
    await waitFor(() => {
      expect(attachImages).toHaveBeenCalledWith([snapshot.slots[0]?.image])
    })
    store.actions.setHistoryOpen(true)
    await waitFor(() => { expect(screen.getByText('再生成')).toBeTruthy() })
    expect(screen.queryByRole('button', { name: '夜间直闪人像' })).toBeNull()
    expect(screen.queryByRole('button', { name: '中世纪现代风室内' })).toBeNull()
    expect(screen.queryByRole('button', { name: '电影感三联剧照' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '爆款主图裂变' }))
    expect(store.getState().aspectRatio).toBe('1:1')
  })

  it('shows the empty history copy and stringifies non-Error list failures', async () => {
    const store = makeStore('dock-empty')
    store.actions.setHistoryOpen(true)
    render(<Image2Dock {...dockProps(store, { listHistory: async () => { throw 'offline' } })} />)
    await waitFor(() => { expect(screen.getByText('offline')).toBeTruthy() })
    cleanup()
    store.actions.setHistoryOpen(true)
    render(<Image2Dock {...dockProps(store)} />)
    await waitFor(() => { expect(screen.getByText('暂无历史')).toBeTruthy() })
  })

  it('closes the empty history and hands focus back to the composer input', async () => {
    const store = makeStore('dock-create-first')
    const stub = document.createElement('input')
    stub.setAttribute('data-composer-input', '')
    document.body.appendChild(stub)
    try {
      render(<Image2Dock {...dockProps(store)} />)
      store.actions.setHistoryOpen(true)
      await waitFor(() => { expect(screen.getByText('暂无历史')).toBeTruthy() })
      fireEvent.click(screen.getByRole('button', { name: '去生成第一张' }))
      expect(store.getState().historyOpen).toBe(false)
      expect(screen.queryByText('暂无历史')).toBeNull()
      // The dock hands focus back in a microtask after the dialog unmounts.
      await waitFor(() => { expect(document.activeElement).toBe(stub) })
    } finally {
      stub.remove()
    }
  })
})

describe('StructuredAttachments filling', () => {
  it('fills slot 0 then slot 1, replaces, and removes', () => {
    const onAddFiles = vi.fn()
    const onRemoveAttachment = vi.fn()
    const file0 = new File([Uint8Array.of(1)], 'product.png', { type: 'image/png' })
    const file1 = new File([Uint8Array.of(2)], 'scene.png', { type: 'image/png' })
    const store = makeStore('structured-test')
    const { rerender, container } = render(<StructuredAttachments
      {...structuredProps(store, { onAddFiles, onRemoveAttachment })} />)
    fireEvent.click(screen.getByRole('button', { name: '产品图' }))
    const inputs = container.querySelectorAll('input[type="file"]')
    fireEvent.change(inputs[0]!, { target: { files: [file0] } })
    expect(onAddFiles).toHaveBeenCalledWith([file0])
    rerender(<StructuredAttachments {...structuredProps(store, {
      attachments: [{ kind: 'image', id: 'd0' as DraftAttachmentId, file: file0, previewUrl: 'blob:0' }],
      onAddFiles,
      onRemoveAttachment,
    })} />)
    fireEvent.change(container.querySelectorAll('input[type="file"]')[1]!, { target: { files: [file1] } })
    expect(onAddFiles).toHaveBeenLastCalledWith([file1])
    rerender(<StructuredAttachments {...structuredProps(store, {
      attachments: [
        { kind: 'image', id: 'd0' as DraftAttachmentId, file: file0, previewUrl: 'blob:0' },
        { kind: 'image', id: 'd1' as DraftAttachmentId, file: file1, previewUrl: 'blob:1' },
      ],
      onAddFiles,
      onRemoveAttachment,
    })} />)
    fireEvent.click(screen.getAllByRole('button', { name: '移除' })[0]!)
    expect(onRemoveAttachment.mock.calls).toEqual([['d1'], ['d0']])
    onRemoveAttachment.mockClear()
    fireEvent.change(container.querySelectorAll('input[type="file"]')[0]!, { target: { files: [] } })
    fireEvent.change(container.querySelectorAll('input[type="file"]')[0]!, { target: { files: [file0] } })
    expect(onRemoveAttachment.mock.calls).toEqual([['d1'], ['d0']])
    expect(onAddFiles).toHaveBeenLastCalledWith([file0, file1])
    rerender(<StructuredAttachments {...structuredProps(store, {
      attachments: [{ kind: 'image', id: 'd0' as DraftAttachmentId, file: file0, previewUrl: 'blob:0' }],
      canAcceptDrop: false,
      onAddFiles,
      onRemoveAttachment,
    })} />)
    fireEvent.change(container.querySelectorAll('input[type="file"]')[0]!, { target: { files: [file0] } })
  })
})

describe('Image2JobNode readings', () => {
  const renderJob = (over: JobData, props: Partial<Image2JobNodeProps> = {}) =>
    render(<Image2JobNode {...jobNodeProps(over, props)} />)

  it('reads stopped, failed, partial, and generating-only running states', () => {
    const stopped = renderJob({
      jobId: 'job-1', prompt: '停', aspectRatio: '1:1', variants: 1,
      snapshot: { ...snapshot, stopped: true }, status: 'completed',
    })
    expect(stopped.container.querySelector('[data-state="stopped"]')).not.toBeNull()
    stopped.unmount()
    const failed = renderJob({
      jobId: 'job-1', prompt: '败', aspectRatio: '1:1', variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'failed', attempt: 1, error: '超时' }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    })
    expect(failed.container.querySelector('[data-state="failed"]')).not.toBeNull()
    expect(screen.getByText('超时')).toBeTruthy()
    failed.unmount()
    const partial = renderJob({
      jobId: 'job-1', prompt: '半', aspectRatio: '1:1', variants: 2,
      snapshot: {
        slots: [
          snapshot.slots[0]!,
          { index: 1, status: 'failed', attempt: 1, error: '503' },
        ],
        succeeded: 1, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    })
    expect(partial.container.querySelector('[data-state="partial"]')).not.toBeNull()
    partial.unmount()
    const running = renderJob({
      jobId: 'job-1', prompt: '跑', aspectRatio: '1:1', variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'generating', attempt: 1 }],
        succeeded: 0, failed: 0, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'running',
    })
    expect(running.container.querySelector('[data-state="running"]')).not.toBeNull()
    expect(screen.getByText('生成中')).toBeTruthy()
    running.unmount()
    const ok = renderJob({
      jobId: 'job-1', prompt: '成', aspectRatio: '9:16', variants: 1,
      snapshot, status: 'completed',
    })
    expect(ok.container.querySelector('[data-state="ok"]')).not.toBeNull()
    ok.unmount()
    const emptyOk = renderJob({
      jobId: 'job-1', prompt: '空', aspectRatio: '1:1', variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'generating', attempt: 1 }],
        succeeded: 0, failed: 0, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    })
    expect(emptyOk.container.querySelector('[data-state="ok"]')).not.toBeNull()
  })

  it.each([
    ['gpt-image-2', 'GPT Image 2'],
    ['gpt-image-2.5', 'GPT Image 2.5'],
    ['nano-banana-3', 'Nano Banana 3'],
  ] as const)('shows %s in four reference results beside a multi-slot result', async (reference, label) => {
    const useAsReference = vi.fn(async () => undefined)
    const references: readonly Image2ReferenceModelResult[] = (
      [reference, 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2'] as const
    ).map((model, index) => ({
      model,
      status: 'succeeded',
      image: {
        attachmentId: `sha256:reference-${String(index)}` as ImageAttachmentRef['attachmentId'],
        mediaType: 'image/png', bytes: 3, width: 64, height: 64,
      },
    }))
    const view = renderJob({
      jobId: 'job-1', prompt: '组图', aspectRatio: '1:1', variants: 2,
      snapshot: {
        slots: [
          { index: 0, status: 'succeeded', attempt: 1, image: { ...snapshot.slots[0]!.image!, attachmentId: 'sha256:main-0' as ImageAttachmentRef['attachmentId'] } },
          { index: 1, status: 'succeeded', attempt: 1, image: { ...snapshot.slots[0]!.image!, attachmentId: 'sha256:main-1' as ImageAttachmentRef['attachmentId'] } },
        ],
        succeeded: 2, failed: 0, stopped: false, model: 'gpt-image-2.5', referenceModels: references,
      },
      status: 'completed',
    }, { useAsReference })
    const regions = view.container.querySelectorAll('[data-image2-reference-models]')
    expect(regions).toHaveLength(1)
    const region = regions[0] as HTMLDetailsElement
    expect(region.open).toBe(false)
    expect(region.querySelector('summary')?.textContent).toBe('参考模型 · 4/4 成功')
    expect(region.querySelectorAll('[data-image2-reference-model]')).toHaveLength(4)
    expect(region.querySelector(`[data-image2-reference-model="${reference}"] strong`)?.textContent)
      .toBe(label)
    fireEvent.click(region.querySelector('summary') as HTMLElement)
    expect(region.querySelector('h3')).toBeNull()
    await waitFor(() => { expect(region.querySelectorAll('img')).toHaveLength(4) })
    const thumbs = region.querySelectorAll('[class*="thumb"]')
    expect(thumbs).toHaveLength(4)
    expect(region.querySelectorAll('[data-image2-reference-model] img')).toHaveLength(4)
    const continueBtn = region.querySelector(`[data-image2-reference-continue="${reference}"]`) as HTMLButtonElement
    expect(continueBtn.disabled).toBe(false)
    fireEvent.click(continueBtn)
    expect(useAsReference).toHaveBeenCalledWith([expect.objectContaining({ attachmentId: 'sha256:reference-0' })])
    // Reference thumbs reuse the same ImageLightbox entry as the main gallery.
    fireEvent.click(region.querySelectorAll('[data-image2-open="reference-thumbnail"]')[0] as HTMLButtonElement)
    expect(screen.getByRole('dialog', { name: '原图预览' })).toBeTruthy()
    // Four cards share one full-width equal-column row (grid 4×1fr), matching the main gallery width.
    const row = region.querySelector('[data-image2-reference-row]') as HTMLElement
    expect(row).toBeTruthy()
    expect(row.className).toMatch(/list/)
    const cards = region.querySelectorAll('[data-image2-reference-model]')
    expect(cards).toHaveLength(4)
    expect(row.querySelectorAll('[data-image2-reference-model]')).toHaveLength(4)
    for (const card of cards) {
      expect((card as HTMLElement).className).toMatch(/model/)
    }
  })

  it('shows each reference model’s own status and failure message', () => {
    renderJob({
      jobId: 'job-1', prompt: '混合结果', aspectRatio: '1:1', variants: 1,
      snapshot: {
        ...snapshot,
        referenceModels: [
          { model: 'gpt-image-2', status: 'generating' },
          { model: 'nano-banana-fast', status: 'succeeded', image: snapshot.slots[0]!.image! },
          { model: 'nano-banana-2-lite', status: 'failed', error: '额度不足', errorSource: 'local' },
          { model: 'nano-banana-2', status: 'succeeded', image: snapshot.slots[0]!.image! },
        ],
      },
      status: 'completed',
    })
    const region = document.querySelector('[data-image2-reference-models]')
    expect(region?.querySelector('summary')?.textContent).toBe('参考模型 · 生成中')
    expect(region?.querySelector('[data-image2-reference-model="gpt-image-2"]')?.textContent).toContain('生成中')
    expect(region?.querySelector('[data-image2-reference-model="nano-banana-fast"]')?.textContent).toContain('成功')
    expect(region?.querySelector('[data-image2-reference-model="nano-banana-2-lite"]')?.textContent).toContain('失败')
    expect(region?.querySelector('[data-image2-reference-model="nano-banana-2-lite"]')?.textContent).toContain('额度不足')
    expect(region?.querySelector('[data-image2-reference-model="nano-banana-2"]')?.textContent).toContain('Nano Banana 2 · 4K')
    expect((region?.querySelector('[data-image2-reference-continue="gpt-image-2"]') as HTMLButtonElement).disabled).toBe(true)
    expect((region?.querySelector('[data-image2-reference-continue="nano-banana-2-lite"]') as HTMLButtonElement).disabled).toBe(true)
    expect((region?.querySelector('[data-image2-reference-continue="nano-banana-fast"]') as HTMLButtonElement).disabled).toBe(false)
  })

  it('summarizes finished reference models with failures', () => {
    renderJob({
      jobId: 'job-1', prompt: '完成摘要', aspectRatio: '1:1', variants: 1,
      snapshot: {
        ...snapshot,
        referenceModels: [
          { model: 'gpt-image-2', status: 'succeeded', image: snapshot.slots[0]!.image! },
          { model: 'nano-banana-fast', status: 'succeeded', image: snapshot.slots[0]!.image! },
          { model: 'nano-banana-2-lite', status: 'failed', error: '额度不足', errorSource: 'local' },
          { model: 'nano-banana-2', status: 'succeeded', image: snapshot.slots[0]!.image! },
        ],
      },
      status: 'completed',
    })
    expect(document.querySelector('[data-image2-reference-models] summary')?.textContent)
      .toBe('参考模型 · 3/4 成功 · 1 失败')
  })
})

describe('Image2 mode store defaults', () => {
  it('starts with includeReferenceModels off until the user opts in', () => {
    const store = makeStore(`defaults-${String(Math.random())}`)
    expect(store.getState().includeReferenceModels).toBe(false)
  })
})

describe('Image2 slot tiles', () => {

  const renderSlots = (data: JobData) => render(<Image2JobNode {...jobNodeProps(data)} />)

  it('holds one tile per slot while the run works, with the header counting progress', () => {
    renderSlots({
      jobId: 'job-1', prompt: '组图', aspectRatio: '9:16', variants: 2,
      snapshot: {
        slots: [
          { index: 0, status: 'generating', attempt: 1 },
          { index: 1, status: 'retrying', attempt: 2 },
        ],
        succeeded: 0, failed: 0, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'running',
    })
    expect(screen.getByText('生成中')).toBeTruthy()
    expect(screen.getByText('重试中')).toBeTruthy()
    expect(screen.getByText('生成中 · 已完成 0/2')).toBeTruthy()
  })

  it('names a failed slot in place, falling back to the all-failed reading', () => {
    renderSlots({
      jobId: 'job-1', prompt: '败', aspectRatio: '1:1', variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'failed', attempt: 1 }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    })
    expect(screen.getByText('第 1 张')).toBeTruthy()
    // A slot that failed with no vendor reason leaves the header reading 'ok';
    // the tile is what tells the user that slot came back empty.
    expect(screen.getByText('全部失败')).toBeTruthy()
  })

  it('shows the model + quality badge on a succeeded tile, using the per-slot override when present', async () => {
    renderSlots({
      jobId: 'job-1', prompt: '徽标', aspectRatio: '1:1', variants: 2,
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K' },
      snapshot: {
        slots: [
          {
            index: 0, status: 'succeeded', attempt: 1,
            image: {
              attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
              mediaType: 'image/png', bytes: 3, width: 64, height: 64,
            },
          },
          {
            index: 1, status: 'succeeded', attempt: 1,
            image: {
              attachmentId: 'sha256:b' as ImageAttachmentRef['attachmentId'],
              mediaType: 'image/png', bytes: 3, width: 64, height: 64,
            },
            // Landed here through a downgrade retry, so this one tile alone
            // differs from the job's own model.
            model: { model: 'gpt-image-2.5', quality: 'standard' },
          },
        ],
        succeeded: 2, failed: 0, stopped: false, model: 'gpt-image-2.5-sunburst', imageSize: '2K',
      },
      status: 'completed',
    })
    await waitFor(() => { expect(screen.getAllByAltText('生成图片')).toHaveLength(2) })
    expect(screen.getByText('GPT Image 2.5 Sunburst · 高清 2K')).toBeTruthy()
    expect(screen.getByText('GPT Image 2.5 · 标准')).toBeTruthy()
  })
})

describe('Image2JobNode actions', () => {
  const renderJob = (data: JobData, over: Partial<Image2JobNodeProps> = {}) =>
    render(<Image2JobNode {...jobNodeProps(data, over)} />)

  it('reveals a starting run and only offers the slot re-run once the job settled', () => {
    const retrySlot = vi.fn(async () => undefined)
    scrollIntoView.mockClear()
    const running = renderJob({
      jobId: 'job-1', prompt: '跑', aspectRatio: '1:1', variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'failed', attempt: 3, error: '503' }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'running',
      settledOnce: false,
    }, { retrySlot })
    // Watchable from the first frame: a run the reader just started scrolls in.
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    // Still running: the job's own retries may yet turn this slot around.
    expect(screen.queryByRole('button', { name: '重试第 1 张' })).toBeNull()
    expect(screen.queryByRole('button', { name: '重新编辑' })).toBeNull()
    running.unmount()

    scrollIntoView.mockClear()
    renderJob({
      jobId: 'job-1', prompt: '败', aspectRatio: '1:1', variants: 1,
      snapshot: {
        slots: [{ index: 0, status: 'failed', attempt: 3, error: '503' }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
      settledOnce: true,
    }, { retrySlot })
    expect(scrollIntoView).not.toHaveBeenCalled()
    const retry = screen.getByRole('button', { name: '重试第 1 张' })
    fireEvent.click(retry)
    expect(retrySlot).toHaveBeenCalledWith('job-1', 0)
    // One request per hole: the tile waits for the job events to answer.
    expect(retry.hasAttribute('disabled')).toBe(true)
  })

  it('records storyboard, retry, and edit once each', async () => {
    const recordUiAction = vi.fn()
    const retrySlot = vi.fn(async () => undefined)
    const reedit = vi.fn(async () => ({ kind: 'filled' as const, skippedReferences: 0 }))
    const split = { detectPanels: vi.fn(async () => []), splitPanels: vi.fn() }
    renderJob({
      jobId: 'job-1', prompt: '分镜', aspectRatio: '1:1', variants: 2,
      snapshot: {
        slots: [
          {
            index: 0, status: 'succeeded', attempt: 1,
            image: {
              attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
              mediaType: 'image/png', bytes: 3, width: 64, height: 64,
            },
          },
          { index: 1, status: 'failed', attempt: 2, error: '503' },
        ],
        succeeded: 1, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
      settledOnce: true,
    }, { recordUiAction, retrySlot, reedit, split })
    fireEvent.click(screen.getByRole('button', { name: '重新编辑' }))
    fireEvent.click(screen.getByRole('button', { name: '重试第 2 张' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '拆分分镜：生成图片' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '拆分分镜：生成图片' }))
    fireEvent.click(screen.getByRole('button', { name: '下载：生成图片' }))
    expect(recordUiAction.mock.calls).toEqual([
      ['image2', 'edit', 'job-1'],
      ['image2', 'retry', 'job-1'],
      ['image2', 'storyboard', 'job-1'],
      ['image2', 'download', 'job-1'],
    ])
    expect(reedit).toHaveBeenCalledTimes(1)
    expect(retrySlot).toHaveBeenCalledTimes(1)
  })

  it('offers edit again once the job has settled and asks before replacing the composer', async () => {
    const reedit = vi.fn()
      .mockResolvedValueOnce({ kind: 'needs-confirm' })
      .mockResolvedValueOnce({ kind: 'needs-confirm' })
      .mockResolvedValueOnce({ kind: 'filled', skippedReferences: 0 })
    renderJob({
      jobId: 'job-1', prompt: '改', aspectRatio: '1:1', variants: 1,
      snapshot, status: 'completed', settledOnce: true,
    }, { reedit })
    fireEvent.click(screen.getByRole('button', { name: '重新编辑' }))
    expect(reedit).toHaveBeenCalledWith('job-1')
    await screen.findByRole('button', { name: '替换当前输入' })
    fireEvent.click(document.querySelector('[data-image2-reedit-cancel]') as HTMLButtonElement)
    expect(reedit).toHaveBeenCalledTimes(1)
    await waitFor(() => { expect(document.querySelector('[data-image2-reedit-replace]')).toBeNull() })
    fireEvent.click(screen.getByRole('button', { name: '重新编辑' }))
    fireEvent.click(await screen.findByRole('button', { name: '替换当前输入' }))
    await waitFor(() => {
      expect(reedit).toHaveBeenLastCalledWith('job-1', { replace: true })
    })
  })

  it('keeps sibling slot re-runs while one slot regenerates in place', () => {
    const retrySlot = vi.fn(async () => undefined)
    renderJob({
      jobId: 'job-1', prompt: '半', aspectRatio: '1:1', variants: 2,
      snapshot: {
        slots: [
          { index: 0, status: 'generating', attempt: 2 },
          { index: 1, status: 'failed', attempt: 3, error: '503' },
        ],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      // In-place retry flips status back to running; settledOnce stays true.
      status: 'running',
      settledOnce: true,
    }, { retrySlot })
    expect(screen.queryByRole('button', { name: '重新生成' })).toBeNull()
    expect(screen.getByRole('button', { name: '重新编辑' })).toBeTruthy()
    const siblingRetry = screen.getByRole('button', { name: '重试第 2 张' })
    fireEvent.click(siblingRetry)
    expect(retrySlot).toHaveBeenCalledWith('job-1', 1)
  })

  it('offers a downgrade for an unstable model batch with failures, retrying every failed slot on the chosen model', () => {
    const retrySlot = vi.fn(async () => undefined)
    renderJob({
      jobId: 'job-1', prompt: '闪断', aspectRatio: '9:16', variants: 2,
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K' },
      snapshot: {
        slots: [
          { index: 0, status: 'failed', attempt: 3, error: 'blocked' },
          { index: 1, status: 'failed', attempt: 3, error: 'blocked' },
        ],
        succeeded: 0, failed: 2, stopped: false, model: 'gpt-image-2.5-sunburst', imageSize: '2K',
      },
      status: 'completed',
    }, { retrySlot })
    expect(screen.getByText('2 张因供应商模型不稳定而失败')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '切换模型重试' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5 · 标准' }))
    expect(retrySlot).toHaveBeenCalledWith('job-1', 0, { model: 'gpt-image-2.5', quality: 'standard' })
    expect(retrySlot).toHaveBeenCalledWith('job-1', 1, { model: 'gpt-image-2.5', quality: 'standard' })
  })

  it('never offers a downgrade for a stable model, even with failures', () => {
    renderJob({
      jobId: 'job-1', prompt: '稳', aspectRatio: '1:1', variants: 1,
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      snapshot: {
        slots: [{ index: 0, status: 'failed', attempt: 3, error: '503' }],
        succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    })
    expect(screen.queryByRole('button', { name: '切换模型重试' })).toBeNull()
  })

  it('hands one committed result back to the composer as a reference', async () => {
    const useAsReference = vi.fn(async () => undefined)
    renderJob({
      jobId: 'job-1', prompt: '参考', aspectRatio: '9:16', variants: 1,
      snapshot, status: 'completed',
    }, { useAsReference })
    const button = await screen.findByRole('button', { name: '作为参考图继续生成：生成图片' })
    fireEvent.click(button)
    expect(useAsReference).toHaveBeenCalledWith([snapshot.slots[0]?.image])
  })

  it('keeps direct continue and download actions without a persistent overflow control', async () => {
    const useAsReference = vi.fn(async () => undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const view = renderJob({
        jobId: 'job-1', prompt: '溢出', aspectRatio: '9:16', variants: 1,
        snapshot, status: 'completed',
      }, { useAsReference })
      await screen.findByAltText('生成图片')
      expect(view.container.querySelector('[data-image2-tile-chrome]')).not.toBeNull()
      expect(view.container.querySelector('[data-image2-tile-overflow]')).toBeNull()
      expect(screen.queryByRole('button', { name: '更多操作：生成图片' })).toBeNull()
      expect(screen.getByRole('button', { name: '下载：生成图片' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '作为参考图继续生成：生成图片' }))
      expect(useAsReference).toHaveBeenCalledWith([snapshot.slots[0]?.image])
    } finally {
      click.mockRestore()
    }
  })

  it('keeps every checkbox visible once any tile is selected', async () => {
    renderJob({
      jobId: 'job-1', prompt: '多选可见', aspectRatio: '1:1', variants: 2,
      snapshot: {
        slots: [
          {
            index: 0, status: 'succeeded', attempt: 1,
            image: {
              attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
              mediaType: 'image/png', bytes: 3, width: 64, height: 64, name: 'a.png',
            },
          },
          {
            index: 1, status: 'succeeded', attempt: 1,
            image: {
              attachmentId: 'sha256:b' as ImageAttachmentRef['attachmentId'],
              mediaType: 'image/png', bytes: 3, width: 64, height: 64, name: 'b.png',
            },
          },
        ],
        succeeded: 2, failed: 0, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    })
    await screen.findByAltText('a.png')
    await screen.findByAltText('b.png')
    const tiles = document.querySelectorAll('[data-image2-tile="committed"]')
    expect(tiles).toHaveLength(2)
    expect([...tiles].every(tile => tile.getAttribute('data-selecting') === null)).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：a.png' }))
    await waitFor(() => {
      const next = document.querySelectorAll('[data-image2-tile="committed"]')
      expect([...next].every(tile => tile.hasAttribute('data-selecting'))).toBe(true)
    })
  })

  it('scrolls a long-form result instead of cropping it to a tile', async () => {
    renderJob({
      jobId: 'job-1', prompt: '详情页', aspectRatio: '9:16', variants: 1,
      snapshot: {
        slots: [{
          index: 0, status: 'succeeded', attempt: 1,
          image: {
            attachmentId: 'sha256:long' as ImageAttachmentRef['attachmentId'],
            mediaType: 'image/png', bytes: 9, width: 64, height: 320,
          },
        }],
        succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    })
    const image = await screen.findByAltText('生成图片')
    // Long-form tiles keep a scroll frame; the image itself is still the open control.
    expect(image.closest('[class*="tileScroll"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看原图：生成图片' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('titles the batch from the prompt and keeps album history off the card', async () => {
    renderJob({
      jobId: 'job-1', prompt: '夜间直闪\n第二行', aspectRatio: '9:16', variants: 1,
      snapshot, status: 'completed',
    })
    expect(screen.getByText('夜间直闪')).toBeTruthy()
    expect(screen.queryByText('← 相册')).toBeNull()
    expect(screen.queryByRole('button', { name: '组图' })).toBeNull()
    await screen.findByAltText('生成图片')
    expect(screen.getByRole('button', { name: '作为参考图继续生成：生成图片' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '下载：生成图片' })).toBeTruthy()
  })

  it('selects tiles and downloads or continues with the selection', async () => {
    const useAsReference = vi.fn(async () => undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      renderJob({
        jobId: 'job-1', prompt: '多选', aspectRatio: '1:1', variants: 2,
        snapshot: {
          slots: [
            {
              index: 0, status: 'succeeded', attempt: 1,
              image: {
                attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
                mediaType: 'image/png', bytes: 3, width: 64, height: 64, name: 'a.png',
              },
            },
            {
              index: 1, status: 'succeeded', attempt: 1,
              image: {
                attachmentId: 'sha256:b' as ImageAttachmentRef['attachmentId'],
                mediaType: 'image/png', bytes: 3, width: 64, height: 64, name: 'b.png',
              },
            },
          ],
          succeeded: 2, failed: 0, stopped: false, model: 'gpt-image-2.5',
        },
        status: 'completed',
      }, { useAsReference })
      await screen.findByAltText('a.png')
      await screen.findByAltText('b.png')
      expect(screen.queryByText('作品 1')).toBeNull()
      fireEvent.click(screen.getByRole('checkbox', { name: '选择：a.png' }))
      fireEvent.click(screen.getByRole('checkbox', { name: '选择：b.png' }))
      const docks = document.querySelectorAll('[data-image2-selection-dock]')
      expect(docks).toHaveLength(1)
      expect(docks[0]?.textContent).toContain('已选 2 张')
      fireEvent.click(screen.getByRole('button', { name: '下载已选' }))
      await waitFor(() => { expect(click).toHaveBeenCalledTimes(2) })
      fireEvent.click(screen.getByRole('button', { name: '用已选继续创作' }))
      expect(useAsReference).toHaveBeenCalledWith([
        expect.objectContaining({ attachmentId: 'sha256:a' }),
        expect.objectContaining({ attachmentId: 'sha256:b' }),
      ])
    } finally {
      click.mockRestore()
    }
  })

  it('keeps one selection dock across job cards with a total count', async () => {
    const jobProps = (jobId: string, name: string, attachmentId: string) => jobNodeProps({
      jobId, prompt: jobId, aspectRatio: '1:1', variants: 1,
      snapshot: {
        slots: [{
          index: 0, status: 'succeeded', attempt: 1,
          image: {
            attachmentId: attachmentId as ImageAttachmentRef['attachmentId'],
            mediaType: 'image/png', bytes: 3, width: 64, height: 64, name,
          },
        }],
        succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    }, { loadImage: vi.fn(async () => `blob:${jobId}`) }, jobId, jobId)
    render(
      <>
        <Image2JobNode {...jobProps('job-a', 'a.png', 'sha256:a')} />
        <Image2JobNode {...jobProps('job-b', 'b.png', 'sha256:b')} />
      </>,
    )
    await screen.findByAltText('a.png')
    await screen.findByAltText('b.png')
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：a.png' }))
    await waitFor(() => {
      expect(document.querySelectorAll('[data-image2-selection-dock]')).toHaveLength(1)
      expect(document.querySelector('[data-image2-selection-dock]')?.getAttribute('data-image2-selection-count')).toBe('1')
    })
    fireEvent.click(screen.getByRole('checkbox', { name: '选择：b.png' }))
    await waitFor(() => {
      expect(document.querySelectorAll('[data-image2-selection-dock]')).toHaveLength(1)
      expect(document.querySelector('[data-image2-selection-dock]')?.getAttribute('data-image2-selection-count')).toBe('2')
    })
    expect(document.querySelector('[data-image2-selection-dock]')?.textContent).toContain('已选 2 张')
  })

  it('opens the lightbox from a direct image click', async () => {
    renderJob({
      jobId: 'job-1', prompt: '点图', aspectRatio: '1:1', variants: 1,
      snapshot, status: 'completed',
    })
    await screen.findByAltText('生成图片')
    fireEvent.click(screen.getByRole('button', { name: '查看原图：生成图片' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('navigates the lightbox across committed images with arrow keys', async () => {
    renderJob({
      jobId: 'job-1', prompt: '灯箱', aspectRatio: '1:1', variants: 2,
      snapshot: {
        slots: [
          {
            index: 0, status: 'succeeded', attempt: 1,
            image: {
              attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
              mediaType: 'image/png', bytes: 3, width: 64, height: 64, name: 'a.png',
            },
          },
          {
            index: 1, status: 'succeeded', attempt: 1,
            image: {
              attachmentId: 'sha256:b' as ImageAttachmentRef['attachmentId'],
              mediaType: 'image/png', bytes: 3, width: 64, height: 64, name: 'b.png',
            },
          },
        ],
        succeeded: 2, failed: 0, stopped: false, model: 'gpt-image-2.5',
      },
      status: 'completed',
    })
    await screen.findByAltText('a.png')
    fireEvent.click(screen.getAllByRole('button', { name: /查看原图/ })[0]!)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'a.png' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => {
      expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'b.png' })).toBeTruthy()
    })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await waitFor(() => {
      expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'a.png' })).toBeTruthy()
    })
  })
})

describe('image2AspectRatioOf', () => {
  it('keeps a ratio this build still offers and refuses one it dropped', () => {
    expect(image2AspectRatioOf('16:9')).toBe('16:9')
    expect(image2AspectRatioOf('2:3')).toBeUndefined()
  })
})

describe('tileSize', () => {
  it('fits the run ratio into the tile box and squares an unknown tag', () => {
    expect(tileSize('9:16')).toEqual({ width: 135, height: 240 })
    expect(tileSize('16:9')).toEqual({ width: 200, height: 113 })
    expect(tileSize('1:1')).toEqual({ width: 200, height: 200 })
    expect(tileSize('portrait')).toEqual({ width: 200, height: 200 })
  })
})

describe('RatioGlyph', () => {
  const shapeOf = (ratio: string): { width: number; height: number; x: number; y: number; rx: number } => {
    const { container } = render(<RatioGlyph ratio={ratio} />)
    const rect = container.querySelector('rect')!
    const read = (name: string) => Number(rect.getAttribute(name))
    return { width: read('width'), height: read('height'), x: read('x'), y: read('y'), rx: read('rx') }
  }

  it('draws a wide ratio at its own proportion, centered and stroked in the inherited color', () => {
    const { container } = render(<RatioGlyph ratio="16:9" />)
    const rect = container.querySelector('rect')!
    // Long edge fills the 13-unit drawing box; the short edge follows the ratio.
    expect(Number(rect.getAttribute('width'))).toBeCloseTo(13)
    expect(Number(rect.getAttribute('height'))).toBeCloseTo(13 * 9 / 16)
    expect(Number(rect.getAttribute('x'))).toBeCloseTo(1.5)
    expect(Number(rect.getAttribute('y'))).toBeCloseTo((16 - 13 * 9 / 16) / 2)
    expect(rect.getAttribute('fill')).toBe('none')
    expect(rect.getAttribute('stroke')).toBe('currentColor')
  })

  it('caps a square corner radius and keeps a narrow shape on its own', () => {
    // 1:1's quarter-side radius (3.25) exceeds the cap; 9:16's (1.83) does not.
    expect(shapeOf('1:1').rx).toBe(2.5)
    expect(shapeOf('9:16')).toEqual({ width: 13 * 9 / 16, height: 13, x: (16 - 13 * 9 / 16) / 2, y: 1.5, rx: 13 * 9 / 16 / 4 })
  })

  it('reads a tag the current ratio list does not carry as square', () => {
    expect(shapeOf('2:3')).toEqual(shapeOf('1:1'))
  })
})

describe('image2JobDefinition match and update', () => {
  const data = {
    jobId: 'job-1' as Image2JobId,
    prompt: '猫',
    aspectRatio: '9:16' as const,
    variants: 1 as const,
    snapshot,
  }

  it('matches start/end, ignores other events, and builds from start location', () => {
    expect(image2JobDefinition.match({ type: 'image2/job-start', seq: 1, data } as never))
      .toEqual({ id: 'job-1', role: 'start' })
    expect(image2JobDefinition.match({ type: 'image2/job-end', seq: 3, data } as never))
      .toEqual({ id: 'job-1', role: 'update' })
    expect(image2JobDefinition.match({ type: 'tool/call', seq: 4, data: {} } as never)).toBeNull()
    expect(image2JobDefinition.publication?.({
      event: { type: 'image2/job-end', seq: 3, data },
      view: undefined, role: 'update', location: { kind: 'unresolved' },
    } as never)).toBe('immediate')
    expect(() => image2JobDefinition.start({} as never, {
      event: { type: 'tool/call', seq: 1, data: {} },
      view: undefined, role: 'start', location: { kind: 'unresolved' },
    } as never, {} as never)).toThrow(/start match is not an image2\/job event/u)
    const started = image2JobDefinition.start({} as never, {
      event: { type: 'image2/job-start', seq: 1, data },
      view: undefined, role: 'start', location: { kind: 'turn', turn: 1 },
    } as never, {} as never)
    expect(started.ended).toBe(false)
    expect(started.settledOnce).toBe(false)
    expect(image2JobDefinition.update({ state: started } as never, {
      event: { type: 'tool/call', seq: 2, data: {} },
      view: undefined, role: 'update', location: { kind: 'unresolved' },
    } as never)).toBe(started)
    const ended = image2JobDefinition.update({ state: started } as never, {
      event: { type: 'image2/job-end', seq: 3, data },
      view: undefined, role: 'update', location: { kind: 'unresolved' },
    } as never)
    expect(ended.ended).toBe(true)
    expect(ended.settledOnce).toBe(true)
    const retrying = image2JobDefinition.update({ state: ended } as never, {
      event: { type: 'image2/job-progress', seq: 4, data },
      view: undefined, role: 'update', location: { kind: 'unresolved' },
    } as never)
    expect(retrying.ended).toBe(false)
    expect(retrying.settledOnce).toBe(true)
    expect(image2JobDefinition.buildViewNode!({
      key: 'k', kind: 'image2-job', id: 'job-1', matches: [], start: undefined, state: undefined, current: new Map(),
    })).toBeNull()
    expect(image2JobDefinition.buildViewNode!({
      key: 'k', kind: 'image2-job', id: 'job-1',
      matches: [{
        event: { type: 'tool/call', seq: 9, data: {} },
        view: undefined, role: 'update', location: { kind: 'unresolved' },
      }],
      start: undefined, state: undefined, current: new Map(),
    } as never)).toBeNull()
    const located = image2JobDefinition.buildViewNode!({
      key: 'k', kind: 'image2-job', id: 'job-1',
      matches: [],
      start: {
        event: { type: 'image2/job-start', seq: 1, data },
        view: undefined, role: 'start', location: { kind: 'turn', turn: 2 },
      },
      state: ended,
      current: new Map(),
    } as never)
    expect(located).toMatchObject({ location: { kind: 'turn', turn: 2 }, data: { status: 'completed' } })
    expect(image2JobDefinition.buildViewNode!({
      key: 'k', kind: 'image2-job', id: 'job-1',
      matches: [], start: undefined, state: ended, current: new Map(),
    })).toBeNull()
    expect(image2JobDefinition.buildViewNode!({
      key: 'k', kind: 'image2-job', id: 'job-1',
      matches: [{
        event: { type: 'tool/call', seq: 1, data: {} },
        view: undefined, role: 'start', location: undefined,
      }],
      start: undefined, state: ended, current: new Map(),
    } as never)).toBeNull()
    expect(image2JobDefinition.buildViewNode!({
      key: 'k', kind: 'image2-job', id: 'job-1', matches: [],
      start: {
        event: { type: 'image2/job-start', seq: 1, data },
        view: undefined, role: 'start', location: undefined,
      },
      state: ended, current: new Map(),
    } as never)).toMatchObject({ location: { kind: 'unresolved' } })
  })

  it('carries the job model through state and view when the event recorded one', () => {
    const withModel = { ...data, model: { model: 'gpt-image-2.5', quality: 'standard' } }
    const started = image2JobDefinition.start({} as never, {
      event: { type: 'image2/job-start', seq: 1, data: withModel },
      view: undefined, role: 'start', location: { kind: 'unresolved' },
    } as never, {} as never)
    expect(started.model).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    const view = image2JobDefinition.buildViewNode!({
      key: 'k', kind: 'image2-job', id: 'job-1', matches: [],
      start: {
        event: { type: 'image2/job-start', seq: 1, data: withModel },
        view: undefined, role: 'start', location: { kind: 'unresolved' },
      },
      state: started, current: new Map(),
    } as never)
    expect(view).toMatchObject({ data: { model: { model: 'gpt-image-2.5', quality: 'standard' } } })
  })
})

describe('composer inject closures', () => {
  it('forwards Remote and conversation verbs from slot inject factories', async () => {
    const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    const set = vi.fn()
    const registerSubmitInterceptor = vi.fn((_sessionId: SessionId, _interceptor: ComposerSubmitInterceptor) => () => undefined)
    const serializeDraftAttachments = vi.fn(async () => ({ attachments: [] }))
    const releaseDraftAttachment = vi.fn()
    const releaseDraftAttachments = vi.fn()
    const resolveImage = vi.fn(async () => 'blob:ref')
    const addAttachments = vi.fn(() => true)
    const createDrafts = vi.fn(() => [{
      kind: 'image' as const,
      id: 'd1',
      file: new File(['x'], 'a.png', { type: 'image/png' }),
      previewUrl: 'blob:d1',
    }])
    const generate = vi.fn(async (_request: Image2GenerateRequest): Promise<{
      ok: boolean
      value?: object
      error?: { code: string; message?: string }
    }> => ({ ok: true, value: { ok: true, value: {} } }))
    const list = vi.fn()
    const setFavorite = vi.fn()
    const deleteRemote = vi.fn()
    const retrySlot = vi.fn()
    const listTemplates = vi.fn(async (): Promise<{
      ok: boolean
      value?: object
      error?: { code: string }
    }> => ({
      ok: true, value: { ok: true, value: { items: [], order: { ids: [] } } },
    }))
    const saveTemplate = vi.fn()
    const renameTemplate = vi.fn()
    const deleteTemplate = vi.fn()
    const setTemplateOrder = vi.fn()
    applyComposer({
      slots,
      uiConversation: { events: { register: vi.fn() } },
      conversation: {
        attachmentPresentation: { set },
        toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => TOOLS, subscribe: () => () => undefined }),
        registerSubmitInterceptor,
        serializeDraftAttachments,
        releaseDraftAttachment,
        releaseDraftAttachments,
        resolveImage,
        createDrafts,
        resolveDraftAttachments: () => [],
        input: { for: () => ({ addAttachments }) },
      },
      ...fakeRoot(),
      remote: {
        $on: () => () => undefined,
        image2: {
          generate, list, setFavorite, delete: deleteRemote, retrySlot,
          listTemplates, saveTemplate, renameTemplate, deleteTemplate, setTemplateOrder,
        },
      },
      sessions: { scope: vi.fn(() => ({ effect: vi.fn() })) },
      locale: { bind: () => t },
    } as never)
    interface InjectedFace {
      setPresentation: (presentation: unknown) => void
      registerSubmitInterceptor: (interceptor: unknown) => () => void
      releaseDraftAttachment: (id: string) => void
      submit: (request: unknown) => Promise<{ ok: boolean; message?: string }>
      listHistory: () => Promise<unknown>
      setFavorite: (jobId: string, favorite: boolean) => Promise<void>
      deleteJob: (jobId: string) => Promise<void>
      attachImages: (refs: readonly ImageAttachmentRef[]) => Promise<void>
      loadImage: (attachment: ImageAttachmentRef, variant: string) => Promise<string>
      retrySlot: (jobId: string, index: number, model?: Image2ModelSelection) => Promise<void>
      useAsReference: (images: readonly ImageAttachmentRef[]) => Promise<void>
    }
    const left = register.mock.calls[0]?.[0].inject?.('s1') as InjectedFace
    left.setPresentation({ kind: 'rail', maxImages: 6 })
    expect(set).toHaveBeenCalledWith('s1', { kind: 'rail', maxImages: 6 })
    left.registerSubmitInterceptor(vi.fn())
    expect(registerSubmitInterceptor).toHaveBeenCalled()
    const registered = registerSubmitInterceptor.mock.calls[0]?.[1]
    await expect(registered?.(send({ text: 'original', composerFocus: { id: 'image2', direct: true } })))
      .resolves.toEqual({ kind: 'error', text: zh['submit.error.modeChanged'] })
    left.releaseDraftAttachment('d1')
    const request = {
      prompt: 'p',
      draftText: 'p',
      references: [],
      imageIds: [],
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '9:16',
      variants: 1,
    }
    await expect(left.submit(request)).resolves.toEqual({ ok: true })
    // A chip-free draft sends no generationPrompt: it would only repeat prompt.
    expect(generate).toHaveBeenCalledWith({
      sessionId: 's1',
      prompt: 'p',
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '9:16',
      variants: 1,
      returnOnStart: true,
    })
    await expect(left.submit({
      ...request,
      inspiration: { id: 'saved-1', origin: 'saved', name: '我的模板' },
    })).resolves.toEqual({ ok: true })
    expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({
      inspiration: { id: 'saved-1', origin: 'saved', name: '我的模板' },
    }))
    await expect(left.submit({ ...request, includeReferenceModels: true })).resolves.toEqual({ ok: true })
    expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({ includeReferenceModels: true }))
    await expect(left.submit({
      ...request,
      baseImages: [{ mediaType: 'image/jpeg', data: 'AQID' }],
    })).resolves.toEqual({ ok: true })
    expect(generate).toHaveBeenCalledWith({
      sessionId: 's1',
      prompt: 'p',
      model: { model: 'gpt-image-2.5', quality: 'standard' },
      aspectRatio: '9:16',
      variants: 1,
      returnOnStart: true,
      images: [{ mediaType: 'image/jpeg', data: 'AQID' }],
    })
    serializeDraftAttachments.mockResolvedValueOnce({ attachments: [
      { type: 'image', mediaType: 'image/png', data: 'BAUG' },
    ] } as never)
    await expect(left.submit({
      ...request,
      imageIds: ['d1'],
      variants: 4,
      baseImages: [
        { mediaType: 'image/jpeg', data: 'AAAA' },
        { mediaType: 'image/jpeg', data: 'AQID' },
        { mediaType: 'image/jpeg', data: 'AgME' },
        { mediaType: 'image/jpeg', data: 'AwQF' },
      ],
    })).resolves.toEqual({ ok: true })
    expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({
      variants: 4,
      slotMasterCount: 4,
      images: [
        { mediaType: 'image/jpeg', data: 'AAAA' },
        { mediaType: 'image/jpeg', data: 'AQID' },
        { mediaType: 'image/jpeg', data: 'AgME' },
        { mediaType: 'image/jpeg', data: 'AwQF' },
        { mediaType: 'image/png', data: 'BAUG' },
      ],
    }))
    serializeDraftAttachments.mockResolvedValueOnce({ attachments: [
      { type: 'image', mediaType: 'image/png', data: 'BAUG' },
    ] } as never)
    await expect(left.submit({
      ...request,
      imageIds: ['d1'],
      baseImages: [{ mediaType: 'image/jpeg', data: 'AQID' }],
    })).resolves.toEqual({ ok: true })
    expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({
      images: [
        { mediaType: 'image/jpeg', data: 'AQID' },
        { mediaType: 'image/png', data: 'BAUG' },
      ],
    }))
    expect(generate.mock.calls.at(-1)?.[0]).not.toHaveProperty('slotMasterCount')

    // An edge choice swaps in the master set of the finish the user picked.
    const fringe = [0, 1, 2, 3].map(index => ({ mediaType: 'image/jpeg' as const, data: `F${String(index)}` }))
    const plain = [0, 1, 2, 3].map(index => ({ mediaType: 'image/jpeg' as const, data: `P${String(index)}` }))
    const product = { mediaType: 'image/png', data: 'BAUG' }
    const edgeSend = async (mode: 'fringe' | 'plain') => {
      serializeDraftAttachments.mockResolvedValueOnce({ attachments: [{ type: 'image', ...product }] } as never)
      await expect(left.submit({
        ...request, imageIds: ['d1'], variants: 4, edge: { mode, masters: { fringe, plain } },
      })).resolves.toEqual({ ok: true })
      return (generate.mock.calls.at(-1)?.[0] as { images?: readonly unknown[] } | undefined)?.images
    }
    await expect(edgeSend('plain')).resolves.toEqual([...plain, product])
    expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({ slotMasterCount: 4 }))
    await expect(edgeSend('fringe')).resolves.toEqual([...fringe, product])

    generate.mockResolvedValueOnce({ ok: false, error: { code: 'session-not-found' } })
    await expect(left.submit(request)).resolves.toEqual({ ok: false, message: 'session-not-found' })
    generate.mockResolvedValueOnce({
      ok: false,
      error: { code: 'gateway/internal', message: 'Declared image type does not match its bytes.' },
    })
    await expect(left.submit(request)).resolves.toEqual({
      ok: false,
      message: 'Declared image type does not match its bytes.',
    })

    const dock = register.mock.calls[1]?.[0].inject?.('s1') as InjectedFace
    list.mockResolvedValueOnce({ ok: false })
    await expect(dock.listHistory()).rejects.toThrow('image2.list failed')
    list.mockResolvedValueOnce({ ok: true, value: { ok: true, value: { items: [{ jobId: 'j' }] } } })
    await expect(dock.listHistory()).resolves.toEqual([{ jobId: 'j' }])
    setFavorite.mockResolvedValueOnce({ ok: false, error: { code: 'job-not-found' } })
    await expect(dock.setFavorite('j', true)).rejects.toThrow('job-not-found')
    setFavorite.mockResolvedValueOnce({ ok: true, value: {} })
    await dock.setFavorite('j', true)
    deleteRemote.mockResolvedValueOnce({ ok: false })
    await expect(dock.deleteJob('j')).rejects.toThrow('image2.delete failed')
    deleteRemote.mockResolvedValueOnce({ ok: true, value: { absent: true } })
    await dock.deleteJob('j')
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['x']) })))
    const ref = {
      attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png' as const, bytes: 3, width: 64, height: 64, name: 'a.png',
    }
    await dock.attachImages([ref])
    expect(createDrafts).toHaveBeenCalled()
    expect(addAttachments).toHaveBeenCalledWith(['d1'])
    const unnamed: ImageAttachmentRef = {
      attachmentId: ref.attachmentId,
      mediaType: ref.mediaType,
      bytes: ref.bytes,
      width: ref.width,
      height: ref.height,
    }
    await dock.attachImages([unnamed])
    await dock.attachImages([])
    const scope = vi.fn(() => undefined)
    register.mockClear()
    applyComposer({
      slots,
      uiConversation: { events: { register: vi.fn() } },
      conversation: {
        attachmentPresentation: { set },
        toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => TOOLS, subscribe: () => () => undefined }),
        registerSubmitInterceptor,
        serializeDraftAttachments,
        releaseDraftAttachment,
        releaseDraftAttachments,
        resolveImage,
        createDrafts,
        resolveDraftAttachments: () => [],
        input: { for: () => ({ addAttachments }) },
      },
      ...fakeRoot(),
      remote: {
        $on: () => () => undefined,
        image2: {
          generate, list, setFavorite, delete: deleteRemote, retrySlot,
          listTemplates, saveTemplate, renameTemplate, deleteTemplate, setTemplateOrder,
        },
      },
      sessions: { scope },
      locale: { bind: () => t },
    } as never)
    const orphanDock = register.mock.calls[1]?.[0].inject?.('s2') as InjectedFace
    await orphanDock.attachImages([ref])
    expect(scope).toHaveBeenCalled()

    const attachments = register.mock.calls.find(([options]) =>
      options.name === 'conversation.input.attachments.structured')?.[0]
    expect(attachments).toBeDefined()

    const node = register.mock.calls.find(([options]) =>
      options.name === 'conversation.chat.node')?.[0]
    const face = node?.inject?.('s1') as InjectedFace
    await face.loadImage(ref, 'display')
    retrySlot.mockResolvedValueOnce({ ok: false, error: { code: 'slot-not-found' } })
    await expect(face.retrySlot('job-1', 1)).rejects.toThrow('slot-not-found')
    retrySlot.mockResolvedValueOnce({ ok: true, value: { ok: true, value: { jobId: 'job-1' } } })
    await face.retrySlot('job-1', 1)
    expect(retrySlot).toHaveBeenLastCalledWith({ sessionId: 's1', jobId: 'job-1', index: 1 })
    // A downgrade retry forwards its model override; an ordinary retry omits it.
    retrySlot.mockResolvedValueOnce({ ok: true, value: { ok: true, value: { jobId: 'job-1' } } })
    await face.retrySlot('job-1', 1, { model: 'gpt-image-2.6', quality: 'hd', size: '1K' })
    expect(retrySlot).toHaveBeenLastCalledWith({
      sessionId: 's1', jobId: 'job-1', index: 1, model: { model: 'gpt-image-2.6', quality: 'hd', size: '1K' },
    })
    // A Host refusal inside a successful carrier reply reaches the card as a sentence.
    retrySlot.mockResolvedValueOnce({ ok: true, value: { ok: false, error: { code: 'slot-not-found' } } })
    await expect(face.retrySlot('job-1', 1)).rejects.toThrow('这张图已不在记录中，无法重试')
    // The same refusal on Send keeps the draft instead of reporting success.
    generate.mockResolvedValueOnce({ ok: true, value: { ok: false, error: { code: 'session-not-found' } } })
    await expect(left.submit(request)).resolves.toEqual({
      ok: false, message: 'Image2：会话已失效，请刷新页面后重新发送',
    })
    await face.useAsReference([ref])
    expect(addAttachments).toHaveBeenLastCalledWith(['d1'])

    const overlay = register.mock.calls.find(([options]) => options.name === 'shell.overlay')?.[0]
    const toast = overlay?.inject?.('s1') as {
      hooks: { savedNotice: { getSnapshot: () => { id: string; title: string } | null } }
    }
    const saving = register.mock.calls[1]?.[0].inject?.('s1') as InjectedFace & {
      saveTemplate: (input: { title: string; prompt: string }) => Promise<void>
    }
    const nodeSave = face as InjectedFace & {
      saveTemplate: (input: { title: string; prompt: string }) => Promise<void>
    }
    // History and the job card share one save, so both raise the same notice.
    expect(nodeSave.saveTemplate).toBe(saving.saveTemplate)
    expect(toast.hooks.savedNotice.getSnapshot()).toBeNull()
    saveTemplate.mockResolvedValueOnce({ ok: false, error: { code: 'save-failed' } })
    await expect(saving.saveTemplate({ title: '猫片', prompt: '一只猫' })).rejects.toThrow('save-failed')
    expect(setTemplateOrder).not.toHaveBeenCalled()
    expect(toast.hooks.savedNotice.getSnapshot()).toBeNull()
    saveTemplate.mockResolvedValueOnce({
      ok: true,
      value: { ok: true, value: { id: 's2', createdAt: 1, title: '猫片', prompt: '一只猫' } },
    })
    listTemplates.mockResolvedValueOnce({ ok: false, error: { code: 'list-failed' } })
    await expect(saving.saveTemplate({ title: '猫片', prompt: '一只猫' })).rejects.toThrow('list-failed')
    expect(toast.hooks.savedNotice.getSnapshot()).toBeNull()
    saveTemplate.mockResolvedValueOnce({
      ok: true,
      value: { ok: true, value: { id: 's2', createdAt: 1, title: '猫片', prompt: '一只猫' } },
    })
    listTemplates.mockResolvedValueOnce({
      ok: true,
      value: { ok: true, value: { items: [], order: { ids: ['s1', 'tpl-triptych'] } } },
    })
    setTemplateOrder.mockResolvedValueOnce({ ok: false, error: { code: 'order-failed' } })
    await expect(nodeSave.saveTemplate({ title: '猫片', prompt: '一只猫' })).rejects.toThrow('order-failed')
    expect(setTemplateOrder).toHaveBeenCalledWith({ ids: ['s2', 's1', 'tpl-triptych'] })
    expect(toast.hooks.savedNotice.getSnapshot()).toBeNull()
    saveTemplate.mockResolvedValueOnce({
      ok: true,
      value: { ok: true, value: { id: 's2', createdAt: 1, title: '猫片', prompt: '一只猫' } },
    })
    listTemplates.mockResolvedValueOnce({
      ok: true,
      value: { ok: true, value: { items: [], order: { ids: ['s1', 'tpl-triptych'] } } },
    })
    setTemplateOrder.mockResolvedValueOnce({
      ok: true, value: { ok: true, value: { ids: ['s2', 's1', 'tpl-triptych'] } },
    })
    await saving.saveTemplate({ title: '猫片', prompt: '一只猫' })
    expect(setTemplateOrder).toHaveBeenLastCalledWith({ ids: ['s2', 's1', 'tpl-triptych'] })
    expect(toast.hooks.savedNotice.getSnapshot()).toMatchObject({ id: 's2', title: '猫片' })
  })

  it('drops a template list that answers after a newer read', async () => {
    const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    type TemplateList = {
      ok: true
      value: { ok: true; value: { items: readonly { id: string }[]; order: { ids: readonly string[] } } }
    }
    let releaseStale: (value: TemplateList) => void = () => undefined
    const stale = new Promise<TemplateList>((resolve) => { releaseStale = resolve })
    const saved = { id: 's-new', createdAt: 2, title: '新的', prompt: '猫' }
    const fresh = {
      ok: true as const,
      value: { ok: true as const, value: { items: [saved], order: { ids: ['s-new'] } } },
    }
    const listTemplates = vi.fn()
      .mockImplementationOnce(() => stale)
      .mockResolvedValueOnce({
        ok: true,
        value: { ok: true, value: { items: [saved], order: { ids: ['s-new'] } } },
      })
      .mockResolvedValueOnce(fresh)
    const saveTemplate = vi.fn(async () => ({
      ok: true,
      value: { ok: true, value: saved },
    }))
    const setTemplateOrder = vi.fn(async () => ({
      ok: true,
      value: { ok: true, value: { ids: ['s-new'] } },
    }))
    applyComposer({
      slots,
      uiConversation: { events: { register: vi.fn() } },
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => TOOLS, subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(),
        serializeDraftAttachments: vi.fn(),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        resolveImage: vi.fn(),
        createDrafts: vi.fn(),
        resolveDraftAttachments: () => [],
        input: { for: vi.fn() },
      },
      ...fakeRoot(),
      remote: {
        $on: () => () => undefined,
        image2: { listTemplates, saveTemplate, setTemplateOrder },
      },
      sessions: { scope: vi.fn() },
      locale: { bind: () => t },
    } as never)
    const dock = register.mock.calls.find(([options]) => options.name === 'conversation.input.dock')?.[0]
      ?.inject?.('s1') as {
      refreshTemplates: () => Promise<void>
      saveTemplate: (input: { title: string; prompt: string }) => Promise<void>
      hooks: { savedTemplates: { getSnapshot: () => { items: readonly { id: string }[] } } }
    }
    const first = dock.refreshTemplates()
    await dock.saveTemplate({ title: '新的', prompt: '猫' })
    expect(dock.hooks.savedTemplates.getSnapshot().items.map(item => item.id)).toEqual(['s-new'])
    releaseStale({
      ok: true,
      value: { ok: true, value: { items: [], order: { ids: [] } } },
    })
    await first
    expect(dock.hooks.savedTemplates.getSnapshot().items.map(item => item.id)).toEqual(['s-new'])
  })

  it('lets the dock enter Image2 mode for its own Session, as the chip does', () => {
    const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    const setFocus = vi.fn()
    applyComposer({
      slots,
      uiConversation: { events: { register: vi.fn() } },
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: setFocus, storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => TOOLS, subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(),
        serializeDraftAttachments: vi.fn(),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        resolveImage: vi.fn(),
        createDrafts: vi.fn(),
        resolveDraftAttachments: () => [],
        input: { for: vi.fn() },
      },
      ...fakeRoot(),
      remote: { $on: () => () => undefined, image2: {} },
      sessions: { scope: vi.fn() },
      locale: { bind: () => t },
    } as never)
    const dock = register.mock.calls.find(([options]) => options.name === 'conversation.input.dock')?.[0]
      ?.inject?.('s1') as { takeFocus: () => void }
    dock.takeFocus()
    expect(setFocus).toHaveBeenCalledWith('s1', 'image2', { hidesModelSeat: true })
  })

  /**
   * Mount the composer with one vendor-read stub and return the chip seat's
   * observation source plus the catalog-notification trigger.
   */
  function mountVendorSeat(modelStatus: Mock): {
    source: ObservableSnapshot<GrsaiModelStatusSnapshot | null>
    notify: () => void
  } {
    const register = vi.fn((_options: Registered, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    let notify: (() => void) | undefined
    const on = vi.fn((_event: string, listener: () => void) => {
      notify = listener
      return () => undefined
    })
    applyComposer({
      slots,
      uiConversation: { events: { register: vi.fn() } },
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        toolPlaceholder: { set: vi.fn(), storeFor: () => createSnapshotStore<string | null>(null) },
        composerToolRoster: () => ({ getSnapshot: () => TOOLS, subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(), serializeDraftAttachments: vi.fn(),
        releaseDraftAttachment: vi.fn(), releaseDraftAttachments: vi.fn(), resolveImage: vi.fn(),
        createDrafts: vi.fn(), resolveDraftAttachments: () => [], input: { for: vi.fn() },
      },
      ...fakeRoot(),
      remote: { $on: on, image2: { modelStatus } },
      sessions: { scope: vi.fn() },
      locale: { bind: () => t },
    } as never)
    const chip = register.mock.calls.find(([options]) => options.name === 'conversation.input.left')?.[0]
    const seat = chip?.inject?.('s1') as ChipSeat
    return { source: seat.hooks.modelStatus, notify: () => notify?.() }
  }

  it('reads the vendor observation for the first mounted seat and republishes it', async () => {
    const snapshot: GrsaiModelStatusSnapshot = {
      sourceUrl: 'https://grsai.example/dashboard', timeZone: 'Asia/Shanghai',
      dailyTimes: ['09:00'], checkedAt: 1_700_000_000_000, unknown: false, nextCheckAt: 1_700_003_600_000,
      models: [{ model: 'gpt-image-2.5-sunburst', status: 'maintenance', message: '维护中，模型正在修复' }],
    }
    const modelStatus = vi.fn()
    modelStatus.mockResolvedValue({ ok: true, value: snapshot })
    const { source, notify } = mountVendorSeat(modelStatus)
    const listener = vi.fn()
    expect(source.getSnapshot()).toBe(null)
    const disposeFirst = source.subscribe(listener)
    await vi.waitFor(() => { expect(source.getSnapshot()).toBe(snapshot) })
    expect(listener).toHaveBeenCalled()
    expect(modelStatus).toHaveBeenCalledTimes(1)
    // A second seat shares one observation instead of reading again.
    const disposeSecond = source.subscribe(vi.fn())
    expect(modelStatus).toHaveBeenCalledTimes(1)
    // A failed read keeps the last observation and marks it unknown.
    modelStatus.mockResolvedValueOnce({ ok: false, error: { code: 'remote-unavailable' } })
    notify()
    await vi.waitFor(() => {
      expect(source.getSnapshot()).toMatchObject({ unknown: true, models: snapshot.models })
    })
    // A read that answers after a newer one started cannot overwrite it.
    let finishLate: ((value: { ok: true; value: GrsaiModelStatusSnapshot }) => void) | undefined
    modelStatus.mockImplementationOnce(() => new Promise((resolve) => { finishLate = resolve }))
    modelStatus.mockResolvedValueOnce({ ok: true, value: { ...snapshot, unknown: true } })
    notify()
    notify()
    await vi.waitFor(() => { expect(modelStatus).toHaveBeenCalledTimes(4) })
    const settled = source.getSnapshot()
    finishLate?.({ ok: true, value: snapshot })
    await vi.waitFor(() => { expect(source.getSnapshot()).toBe(settled) })
    // A read that fails after a newer one started cannot mark the fresh answer unknown.
    let failLate: ((reason: Error) => void) | undefined
    modelStatus.mockImplementationOnce(() => new Promise((_resolve, reject) => { failLate = reject }))
    modelStatus.mockResolvedValueOnce({ ok: true, value: snapshot })
    notify()
    notify()
    await vi.waitFor(() => { expect(modelStatus).toHaveBeenCalledTimes(6) })
    failLate?.(new Error('remote-unavailable'))
    await vi.waitFor(() => { expect(source.getSnapshot()).toBe(snapshot) })
    disposeFirst()
    disposeSecond()
    // Once no seat is mounted, the next mount reads again.
    const disposeThird = source.subscribe(vi.fn())
    expect(modelStatus).toHaveBeenCalledTimes(7)
    disposeThird()
  })

  it('leaves the vendor observation absent when the first read fails', async () => {
    const modelStatus = vi.fn()
    modelStatus.mockResolvedValue({ ok: false, error: { code: 'remote-unavailable' } })
    const { source } = mountVendorSeat(modelStatus)
    const dispose = source.subscribe(vi.fn())
    await vi.waitFor(() => { expect(modelStatus).toHaveBeenCalledTimes(1) })
    expect(source.getSnapshot()).toBe(null)
    dispose()
  })
})

interface ChipSeat {
  hooks: { modelStatus: ObservableSnapshot<GrsaiModelStatusSnapshot | null> }
}

describe('stores and templates', () => {
  it('keeps viral-hero on the Image2 template path and locks a square ratio', async () => {
    const template = image2Template('tpl-viral-hero')!
    expect(template).toMatchObject({ id: 'tpl-viral-hero', minImages: 1, aspectRatio: '1:1' })
    expect(template.structuredMode).toBeUndefined()
    expect(template.slotKeys).toBeUndefined()
    expect(template.variants).toBeUndefined()
    expect(template.baseImages).toBeUndefined()
    expect(template.prompt).toBe(viralHeroPrompt())
    const keepAt = template.prompt.indexOf('必须保住')
    const personAt = template.prompt.indexOf('有人物时，随机换模特、发型、场景背景和衣服')
    const garmentAt = template.prompt.indexOf('若商品就是这件衣服')
    const stillAt = template.prompt.indexOf('没有人物时，不要新增人物、身体或手')
    const failAt = template.prompt.indexOf('翻拍算不合格')
    expect(keepAt).toBeGreaterThanOrEqual(0)
    expect(personAt).toBeGreaterThan(keepAt)
    expect(garmentAt).toBeGreaterThan(personAt)
    expect(stillAt).toBeGreaterThan(garmentAt)
    expect(failAt).toBeGreaterThan(stillAt)
    expect(template.prompt).toContain('一次至少换其中三项')
    expect(template.prompt).toContain('卖上衣时可以换裤子和鞋')
    expect(template.prompt).toContain('书、玩具、摆件')
    expect(template.prompt).toContain('不要理解成必须是棒球帽')
    expect(template.prompt).not.toContain('方案1')
    expect(template.prompt).not.toContain('方案2')
    expect(template.prompt).not.toContain('不换模特')
    expect(template.prompt).not.toContain('同一张脸')
    expect(template.prompt).not.toContain('参考图1')
    expect(template.prompt).not.toContain('参考图2')
    await expect(`${template.prompt}\n`).toMatchFileSnapshot('./expected/viral-hero-prompt.expected.txt')
    const setTemplateId = vi.fn()
    const setAspectRatio = vi.fn()
    const setVariants = vi.fn()
    const setDraft = vi.fn()
    applyImage2Template(template, {
      setTemplateId, setAspectRatio, setVariants, setDraft,
    })
    expect(setTemplateId).toHaveBeenCalledWith('tpl-viral-hero')
    expect(setAspectRatio).toHaveBeenCalledWith('1:1')
    expect(setDraft).toHaveBeenCalledWith(template.prompt)
    expect(setVariants).not.toHaveBeenCalled()
    expect([...IMAGE2_VARIANT_COUNTS]).toEqual([1, 2, 4, 6, 8])
    for (const count of IMAGE2_VARIANT_COUNTS) {
      cleanup()
      const store = makeStore(`viral-hero-${String(count)}`)
      store.actions.setTemplateId('tpl-viral-hero')
      store.actions.setVariants(count)
      let interceptor: ComposerSubmitInterceptor | undefined
      const submit = vi.fn(async (_request: Parameters<Image2ChipProps['submit']>[0]) => ({ ok: true as const }))
      const setPresentation = vi.fn()
      render(<Image2Chip {...chipProps({
        useStore: store.useStore, actions: store.actions, submit, t, useProjection: () => undefined,
        setPresentation,
        releaseDraftAttachment: vi.fn(),
        registerSubmitInterceptor: (fn) => {
          interceptor = fn
          return () => undefined
        },
      })} />)
      await waitFor(() => { expect(interceptor).toBeDefined() })
      await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'rail', maxImages: 6 }) })
      expect(setPresentation).not.toHaveBeenCalledWith({ kind: 'structured' })
      if (count === 6) {
        const countButton = screen.getByRole<HTMLButtonElement>('button', { name: '生成张数' })
        expect(countButton.disabled).toBe(false)
        fireEvent.click(countButton)
        expect(screen.getAllByRole('menuitem').map(item => item.textContent))
          .toEqual(['1 张', '2 张', '4 张', '6 张', '8 张'])
      }
      await expect(interceptor?.(send({
        text: '', attachmentIds: [],
      }))).resolves.toEqual({ kind: 'error', text: t('submit.error.minImages', { count: 1 }) })
      expect(submit).not.toHaveBeenCalled()
      await expect(interceptor?.(send({
        text: '',
        attachmentIds: ['source' as DraftAttachmentId],
      }))).resolves.toEqual({ kind: 'success' })
      const payload = submit.mock.calls.at(-1)?.[0]
      expect(payload).toEqual(expect.objectContaining({
        prompt: template.prompt,
        imageIds: ['source'],
        variants: count,
        aspectRatio: '1:1',
      }))
      expect(payload).not.toHaveProperty('baseImages')
      expect(payload).not.toHaveProperty('edge')
      expect(payload).not.toHaveProperty('slotMasterCount')
      if (count === 1) {
        const ratioButton = screen.getByRole<HTMLButtonElement>('button', { name: '画面比例' })
        expect(ratioButton.disabled).toBe(true)
        expect(ratioButton.textContent).toContain('1:1')
        expect(screen.queryByRole('button', { name: '裂变松紧' })).toBeNull()
        fireEvent.click(ratioButton)
        expect(screen.queryByRole('menuitem', { name: '9:16' })).toBeNull()
        expect(store.getState().aspectRatio).toBe('1:1')
      }
    }
  })

  it('pins the design-to-photo editing instructions', async () => {
    await expect(`${image2Template('tpl-design-to-photo')!.prompt}\n`)
      .toMatchFileSnapshot('./expected/design-to-photo-prompt.expected.txt')
  })

  it('requires two ordered images and keeps the selected generation settings', async () => {
    const store = makeStore('design-submit')
    store.actions.setTemplateId('tpl-design-to-photo')
    store.actions.setAspectRatio('4:3')
    store.actions.setVariants(2)
    let interceptor: ComposerSubmitInterceptor | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    render(<Image2Chip {...chipProps({
      useStore: store.useStore, actions: store.actions, submit, t, useProjection: () => undefined,
      setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(),
      registerSubmitInterceptor: (fn) => {
        interceptor = fn
        return () => undefined
      },
    })} />)
    await waitFor(() => { expect(interceptor).toBeDefined() })
    const batches: readonly (readonly DraftAttachmentId[])[] = [
      [],
      ['design' as DraftAttachmentId],
      ['design' as DraftAttachmentId, 'photo' as DraftAttachmentId, 'extra' as DraftAttachmentId],
    ]
    for (const ids of batches) {
      const attempt = interceptor?.(send({ text: '', attachmentIds: ids }))
      await expect(attempt).resolves.toEqual({ kind: 'error', text: t('submit.error.structuredImages') })
    }
    expect(submit).not.toHaveBeenCalled()
    const lastAttempt = interceptor?.(send({ text: '', attachmentIds: ['design' as DraftAttachmentId, 'photo' as DraftAttachmentId] }))
    await expect(lastAttempt).resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      prompt: image2Template('tpl-design-to-photo')!.prompt,
      imageIds: ['design', 'photo'], aspectRatio: '4:3', variants: 2,
      model: store.getState().model,
    }))
  })

  it('pins the fixed-master editing instructions', async () => {
    await expect(`${image2Template('tpl-scarf-fold')!.prompt}\n`)
      .toMatchFileSnapshot('./expected/scarf-fold-prompt.expected.txt')
  })

  it('writes aspect and variant actions and looks up templates', () => {
    const store = makeStore('store-actions')
    store.actions.setAspectRatio('4:3')
    store.actions.setVariants(4)
    expect(store.getState()).toMatchObject({ aspectRatio: '4:3', variants: 4 })
    expect(image2Template(null)).toBeUndefined()
    expect(image2Template('tpl-ecommerce')?.id).toBe('tpl-ecommerce')
    const setTemplateId = vi.fn()
    const setAspectRatio = vi.fn()
    applyImage2Template(image2Template('tpl-ecommerce')!, { setTemplateId, setAspectRatio })
    expect(setTemplateId).toHaveBeenCalledWith('tpl-ecommerce')
    expect(setAspectRatio).not.toHaveBeenCalled()
    const setDraft = vi.fn()
    applyImage2Template(image2Template('tpl-viral-hero')!, { setTemplateId, setAspectRatio, setDraft })
    expect(setAspectRatio).toHaveBeenCalledWith('1:1')
    expect(setDraft).toHaveBeenCalled()
    const setModel = vi.fn()
    const transparent = image2Template('tpl-transparent')!
    setDraft.mockClear()
    applyImage2Template(transparent, { setTemplateId, setAspectRatio, setModel, setDraft })
    expect(setModel).toHaveBeenCalledWith({
      model: 'nano-banana-3', quality: 'hd', size: '4K', background: 'transparent',
    })
    expect(setDraft).toHaveBeenCalledWith(transparent.prompt)
    applyImage2Template({ id: 'old-nano', prompt: '旧模板', model: { model: 'nano-banana-2.1', quality: 'standard' } },
      { setTemplateId, setAspectRatio, setModel })
    expect(setModel).toHaveBeenLastCalledWith({ model: 'nano-banana-2.1', quality: 'hd', size: '2K' })
    const setVariants = vi.fn()
    applyImage2Template(image2Template('tpl-scarf-fold')!, {
      setTemplateId, setAspectRatio, setVariants, setDraft,
    })
    expect(setAspectRatio).toHaveBeenCalledWith('3:4')
    expect(setVariants).toHaveBeenCalledWith(4)
    expect(image2Template('tpl-scarf-fold')?.baseImages).toHaveLength(4)
    expect(image2Template('tpl-scarf-fold')?.baseImages?.[0]?.mediaType).toBe('image/jpeg')
    expect(image2Template('tpl-scarf-fold')?.prompt).toContain('编辑参考图1这张固定摆拍母版')
    expect(image2Template('tpl-scarf-fold')?.prompt).toContain('四摆法各一')
    expect(image2Template('tpl-scarf-fold')?.prompt).not.toContain('多张输出也保持相同的折法')
  })
})

describe('image2JobDefinition', () => {
  it('builds a Node from a progress-only window using the checkpoint payload', () => {
    const event = {
      type: 'image2/job-progress' as const,
      seq: SessionSeq(12),
      time: 0,
      data: image2JobEventDataOf({
        jobId: 'job-1' as Image2JobId,
        prompt: '猫',
        aspectRatio: '9:16' as const,
        variants: 1 as const,
        snapshot,
      }),
    }
    const match: ConversationMatch = {
      event, role: 'update', location: { kind: 'unresolved' },
    }
    expect(image2JobDefinition.publication?.(match)).toBe('animation-frame')
    const node = image2JobDefinition.buildViewNode!({
      key: 'image2-job:job-1',
      kind: 'image2-job',
      id: 'job-1',
      matches: [match],
      start: undefined,
      state: undefined,
      current: new Map(),
    })
    expect(node).toMatchObject({
      kind: 'image2-job',
      anchorSeq: 12,
      data: { jobId: 'job-1', status: 'running', settledOnce: false, prompt: '猫' },
    })
  })

  it('keeps settledOnce through a progress update after job-end', () => {
    const data = {
      jobId: 'job-1' as Image2JobId,
      prompt: '猫',
      aspectRatio: '9:16' as const,
      variants: 1 as const,
      snapshot,
    }
    const ended = image2JobDefinition.update({
      state: { ...data, ended: true, settledOnce: true },
    } as never, {
      event: { type: 'image2/job-progress', seq: 4, data },
      view: undefined, role: 'update', location: { kind: 'unresolved' },
    } as never)
    expect(ended).toMatchObject({ ended: false, settledOnce: true })
    const fromMatches = image2JobDefinition.buildViewNode!({
      key: 'k', kind: 'image2-job', id: 'job-1',
      matches: [
        {
          event: { type: 'image2/job-end', seq: 3, data },
          view: undefined, role: 'update', location: { kind: 'unresolved' },
        },
        {
          event: { type: 'image2/job-progress', seq: 4, data },
          view: undefined, role: 'update', location: { kind: 'unresolved' },
        },
      ],
      start: undefined,
      state: undefined,
      current: new Map(),
    } as never)
    expect(fromMatches).toMatchObject({
      data: { status: 'running', settledOnce: true },
    })
  })
})
