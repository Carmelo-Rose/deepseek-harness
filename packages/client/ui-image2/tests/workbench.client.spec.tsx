// @vitest-environment jsdom
/** Image2 Studio workbench, visual style-picker modal, and Image-to-Video tile handoff. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import {
  allowAllAccess, bindSnapshotSelector, contextMenuHook, makeTranslate, sessionSnapshot,
} from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  ComposerImageAttachment, ComposerSubmitInterceptor, ComposerSubmitReference,
  DraftAttachmentId, InputActions, InputState,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StandardPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2SavedTemplateId } from '@deepseek-ai/dsh-image2-mode/types'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { GenerateImageRow } from '../src/client/GenerateImageRow.tsx'
import { Image2Chip } from '../src/client/Image2Chip.tsx'
import { Image2JobNode } from '../src/client/Image2JobNode.tsx'
import { Image2SplitNode } from '../src/client/Image2SplitNode.tsx'
import { Image2Workbench, type Image2WorkbenchProps } from '../src/client/Image2Workbench.tsx'
import { IMAGE2_SUBJECT_SOURCE } from '../src/client/constants.ts'
import { apply as applyBrowser } from '../src/client/index.ts'
import { apply as applyComposer } from '../src/client/composer.ts'
import { zh } from '../src/client/locales.ts'
import type { Image2SavedTemplatesState } from '../src/client/saved-templates.ts'
import { createImage2Store } from '../src/client/stores.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete (globalThis as { __dshImage2GallerySelection__?: unknown }).__dshImage2GallerySelection__
  document.getElementById('image2-selection-dock-host')?.remove()
})

Element.prototype.scrollIntoView = vi.fn()

const t = makeTranslate(zh)
const sid = SessionId('image2-workbench-test')
const unused = (): never => { throw new Error('unused seat') }

const input: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
const inputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
  insertText: () => false,
  insertQuote: () => false,
  setDraft: vi.fn(),
  persistDraft: vi.fn(),
  addAttachments: () => true,
  removeAttachment: vi.fn(),
  pruneAttachments: vi.fn(),
  submit: vi.fn(),
}

const standard: StandardPropsOf<'conversation.input.workbench'> = {
  sessionId: sid,
  useSession: bindSnapshotSelector(createSnapshotStore(sessionSnapshot(sid))),
  useContextMenu: contextMenuHook(),
  useProjection: () => undefined,
  useConversation: unused,
  useInput: bindSnapshotSelector(createSnapshotStore(input)),
  inputActions,
  useChat: unused,
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  usePanelInfo: unused,
  useTrajectory: unused,
  useWorkspaces: unused,
  useResource: unused,
  ...allowAllAccess,
}

function makeAttachment(id: string, name: string): ComposerImageAttachment {
  return {
    kind: 'image',
    id: id as DraftAttachmentId,
    file: new File(['img'], name, { type: 'image/png' }),
    previewUrl: `blob:${id}`,
  }
}

describe('Image2Workbench & Image2StyleModal', () => {
  it('opens the categorized style picker, switches between built-in, saved, and free styles, and manages slots', async () => {
    const store = createImage2Store().create('wb-1')
    const setDraft = vi.fn()
    const onAddFiles = vi.fn()
    const onRemoveAttachment = vi.fn()
    const savedRef: ImageAttachmentRef = {
      attachmentId: 'sha256:saved-1' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png',
      bytes: 12,
      width: 100,
      height: 100,
    }
    const savedStore = createSnapshotStore<Image2SavedTemplatesState>({
      items: [
        { id: 'saved-1' as Image2SavedTemplateId, createdAt: 1, title: '主图高光', prompt: '主图高光提示词', thumbnail: savedRef },
        { id: 'saved-2' as Image2SavedTemplateId, createdAt: 2, title: '无缩略模板', prompt: '无缩略提示词' },
      ],
      order: [],
      loaded: true,
    })
    const loadImage = vi.fn(async (ref: ImageAttachmentRef) => {
      if (String(ref.attachmentId) === 'sha256:saved-1') return 'blob:saved-thumb'
      throw new Error('missing')
    })

    const buildProps = (attachments: readonly ComposerImageAttachment[]): Image2WorkbenchProps => ({
      ...standard,
      inputActions: { ...inputActions, setDraft },
      attachments,
      canAcceptDrop: true,
      canSubmit: true,
      locked: false,
      uploads: {},
      onAddFiles,
      onRemoveAttachment,
      onRetryFile: vi.fn(),
      uploadFailureText: reason => reason,
      pickAttachments: vi.fn(),
      useStore: bindSnapshotSelector(store),
      actions: store.actions,
      useSavedTemplates: bindSnapshotSelector(savedStore),
      loadImage,
      t,
    })

    const { rerender, container } = render(<Image2Workbench {...buildProps([])} />)

    expect(screen.getByRole('button', { name: '更换风格：自由生图' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '商品' })).toBeTruthy()

    const firstFile = new File(['1'], 'first.png', { type: 'image/png' })
    fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [firstFile] },
    })
    expect(onAddFiles).toHaveBeenLastCalledWith([firstFile])

    const img0 = makeAttachment('a0', 'prod.png')
    const img1 = makeAttachment('a1', 'ref.png')
    rerender(<Image2Workbench {...buildProps([img0, img1])} />)
    const inputs = container.querySelectorAll('input[type="file"]')
    const replacement = new File(['r'], 'replace.png', { type: 'image/png' })
    fireEvent.change(inputs[0] as HTMLInputElement, { target: { files: [replacement] } })
    expect(onRemoveAttachment).toHaveBeenCalledWith('a1')
    expect(onRemoveAttachment).toHaveBeenCalledWith('a0')
    expect(onAddFiles).toHaveBeenLastCalledWith([replacement, img1.file])

    fireEvent.change(inputs[1] as HTMLInputElement, { target: { files: [replacement] } })
    const removeButtons = screen.getAllByRole('button', { name: zh['slot.remove'] })
    fireEvent.click(removeButtons[1] as HTMLButtonElement)
    fireEvent.click(removeButtons[0] as HTMLButtonElement)

    fireEvent.click(screen.getByRole('button', { name: '更换风格：自由生图' }))
    const dialog = screen.getByRole('dialog', { name: '选择风格' })
    await waitFor(() => { expect(loadImage).toHaveBeenCalledWith(savedRef, 'display') })

    fireEvent.click(within(dialog).getByRole('tab', { name: '我的模板' }))
    fireEvent.click(within(dialog).getByText('主图高光'))
    expect(store.getSnapshot().templateId).toBe('saved-1')
    expect(setDraft).toHaveBeenLastCalledWith('主图高光提示词')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '更换风格：主图高光' })).toBeTruthy()
    })

    loadImage.mockRejectedValueOnce(new Error('gone'))
    act(() => { store.actions.setTemplateId('saved-2') })
    rerender(<Image2Workbench {...buildProps([])} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '更换风格：无缩略模板' })).toBeTruthy()
    })

    act(() => {
      savedStore.set({
        items: [{
          id: 'saved-broken' as Image2SavedTemplateId,
          createdAt: 3,
          title: '破损缩略',
          prompt: '破损提示词',
          thumbnail: { ...savedRef, attachmentId: 'sha256:broken' as ImageAttachmentRef['attachmentId'] },
        }],
        order: [],
        loaded: true,
      })
      store.actions.setTemplateId('saved-broken')
    })
    fireEvent.click(screen.getByRole('button', { name: '更换风格：破损缩略' }))
    const dialog2 = screen.getByRole('dialog', { name: '选择风格' })
    fireEvent.click(within(dialog2).getByRole('tab', { name: '创意大片' }))
    fireEvent.click(within(dialog2).getByText('自由生图'))
    expect(store.getSnapshot().templateId).toBeNull()
    expect(setDraft).toHaveBeenLastCalledWith('')

    fireEvent.click(screen.getByRole('button', { name: '更换风格：自由生图' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: '选择风格' })).getByText('自由生图'))
    expect(store.getSnapshot().templateId).toBeNull()

    for (const structuredId of ['tpl-replace-product', 'tpl-design-to-photo', 'tpl-ref-gen'] as const) {
      fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
      const modal = screen.getByRole('dialog', { name: '选择风格' })
      fireEvent.click(within(modal).getByRole('tab', { name: '场景换款' }))
      fireEvent.click(within(modal).getByText(zh[`template.${structuredId}.title`]))
      expect(store.getSnapshot().templateId).toBe(structuredId)
    }

    rerender(<Image2Workbench {...buildProps([img0, img1])} />)
    const structuredInputs = container.querySelectorAll('input[type="file"]')
    fireEvent.change(structuredInputs[0] as HTMLInputElement, { target: { files: [replacement] } })
    fireEvent.change(structuredInputs[1] as HTMLInputElement, { target: { files: [replacement] } })
    const structuredRemoves = screen.getAllByRole('button', { name: zh['slot.remove'] })
    fireEvent.click(structuredRemoves[1] as HTMLButtonElement)
    fireEvent.click(structuredRemoves[0] as HTMLButtonElement)

    act(() => { store.actions.setTemplateId('tpl-scarf-fold') })
    rerender(<Image2Workbench {...buildProps([])} />)

    fireEvent.click(screen.getByRole('button', { name: '更换风格' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: '选择风格' })).getByRole('button', { name: '管理模板' }))
    expect(store.getSnapshot().templatesOpen).toBe(true)
  })
})

describe('Image2Chip Studio reference menu & mode switcher', () => {
  it('picks attachments, opens the subject panel, and switches directly to Video Studio mode', () => {
    const store = createImage2Store().create('chip-studio')
    const pickAttachments = vi.fn()
    const openSubjectPanel = vi.fn()
    const setFocus = vi.fn()

    render(
      <Image2Chip
        {...standard}
        registerActivation={() => () => undefined}
        pickAttachments={pickAttachments}
        useStore={bindSnapshotSelector(store)}
        actions={store.actions}
        useToolFocus={bindSnapshotSelector(createSnapshotStore<string | null>('image2'))}
        useToolRoster={bindSnapshotSelector(createSnapshotStore([
          { id: 'image2', label: '图片生成' },
          { id: 'generate-video', label: '视频生成' },
        ]))}
        useSavedTemplates={bindSnapshotSelector(createSnapshotStore<Image2SavedTemplatesState>({
          items: [], order: [], loaded: true,
        }))}
        useModelStatus={bindSnapshotSelector(createSnapshotStore(null))}
        setPresentation={vi.fn()}
        registerSubmitInterceptor={() => () => undefined}
        releaseDraftAttachment={vi.fn()}
        imageAttachmentIds={ids => ids}
        setFocus={setFocus}
        setPlaceholder={vi.fn()}
        setSubjectBlock={vi.fn()}
        openSubjectPanel={openSubjectPanel}
        dropSubjectsOfImage={vi.fn()}
        submit={vi.fn(async () => ({ ok: true as const }))}
        endSubjectSend={vi.fn()}
        loadImage={vi.fn(async () => 'blob:x')}
        t={t}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '参考内容' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '上传参考图' }))
    expect(pickAttachments).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: '参考内容' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '创建 @ 主体' }))
    expect(openSubjectPanel).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: '切换创作类型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '视频生成' }))
    expect(setFocus).toHaveBeenCalledWith('generate-video')
  })

  it('covers remaining Studio chip interceptor, entitlement, and menu close branches', async () => {
    const store = createImage2Store().create('chip-branches')
    store.actions.setIncludeReferenceModels(true)
    store.actions.setReferenceModels(['gpt-image-2', 'nano-banana-2'])
    const inputStore = createSnapshotStore<InputState>({
      draft: '', attachmentIds: ['keep' as DraftAttachmentId, 'gone' as DraftAttachmentId], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
    })
    const dropSubjectsOfImage = vi.fn()
    const endSubjectSend = vi.fn()
    const submit = vi.fn(async () => ({ ok: true as const }))
    let interceptor: ComposerSubmitInterceptor | undefined
    render(
      <Image2Chip
        {...standard}
        useProjection={(key: string) => key === 'entitlements' ? { 'image2.variants': ['1', '2', '4'] } : undefined}
        useInput={bindSnapshotSelector(inputStore)}
        registerActivation={() => () => undefined}
        pickAttachments={vi.fn()}
        useStore={bindSnapshotSelector(store)}
        actions={store.actions}
        useToolFocus={bindSnapshotSelector(createSnapshotStore<string | null>('image2'))}
        useToolRoster={bindSnapshotSelector(createSnapshotStore([{ id: 'image2', label: '图片生成' }]))}
        useSavedTemplates={bindSnapshotSelector(createSnapshotStore<Image2SavedTemplatesState>({
          items: [], order: [], loaded: true,
        }))}
        useModelStatus={bindSnapshotSelector(createSnapshotStore(null))}
        setPresentation={vi.fn()}
        registerSubmitInterceptor={(fn) => {
          interceptor = fn
          return () => undefined
        }}
        releaseDraftAttachment={vi.fn()}
        imageAttachmentIds={ids => ids}
        setFocus={vi.fn()}
        setPlaceholder={vi.fn()}
        setSubjectBlock={vi.fn()}
        dropSubjectsOfImage={dropSubjectsOfImage}
        openSubjectPanel={vi.fn()}
        submit={submit}
        endSubjectSend={endSubjectSend}
        loadImage={vi.fn(async () => 'blob:x')}
        t={t}
      />,
    )

    act(() => {
      inputStore.set({
        ...inputStore.getSnapshot(),
        attachmentIds: ['keep' as DraftAttachmentId],
      })
    })
    expect(dropSubjectsOfImage).toHaveBeenCalledWith('gone')

    const subject: ComposerSubmitReference = {
      source: IMAGE2_SUBJECT_SOURCE, ref: 'sub-1', offset: 0, length: 4, serializedText: '@hat',
    }
    await expect(interceptor?.({
      sessionId: sid, text: '主体图', draftText: '主体图', references: [subject],
      attachmentIds: [], mode: 'queue', signal: new AbortController().signal,
    })).resolves.toEqual({ kind: 'success' })
    expect(endSubjectSend).toHaveBeenCalledWith(['sub-1'], true)

    await expect(interceptor?.({
      sessionId: sid, text: '无数组', draftText: '无数组',
      references: 0 as never,
      attachmentIds: [], mode: 'queue', signal: new AbortController().signal,
    })).resolves.toEqual({ kind: 'success' })

    fireEvent.click(screen.getByRole('button', { name: '参考内容' }))
    fireEvent.click(screen.getByRole('menuitem', { name: zh['studio.reference.upload'] }))
    fireEvent.click(screen.getByRole('button', { name: '参考内容' }))
    fireEvent.click(screen.getByRole('menuitem', { name: zh['studio.reference.subject'] }))
    fireEvent.click(screen.getByRole('button', { name: '参考内容' }))
    fireEvent.keyDown(document, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.keyDown(document, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const refsToggle = screen.getByRole('menuitem', { name: /同时出参考/ })
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    fireEvent.pointerEnter(refsToggle.parentElement as HTMLElement)
    fireEvent.click(within(screen.getAllByRole('menu').at(-1) as HTMLElement).getByRole('menuitem', { name: 'Nano Banana Fast' }))

    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))

    act(() => { store.actions.setTemplateId('tpl-viral-hero') })
    expect(screen.getByRole('button', { name: '画面比例' }).textContent).toContain('1:1')

    act(() => { store.actions.setTemplateId('tpl-scarf-fold') })
    fireEvent.click(screen.getByRole('button', { name: zh['control.edge'] }))
    fireEvent.click(screen.getByRole('button', { name: zh['control.edge'] }))
    await expect(interceptor?.({
      sessionId: sid, text: '围巾', draftText: '围巾', references: [],
      attachmentIds: ['keep' as DraftAttachmentId], mode: 'queue', signal: new AbortController().signal,
    })).resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      prompt: '围巾',
      edge: expect.objectContaining({ mode: store.getSnapshot().edgeMode }),
    }))

    act(() => {
      store.actions.setTemplateId(null)
      store.actions.setVariants(8)
    })
  })
})

describe('Image-to-Video tile handoff across Job, Split, and Tool rows', () => {
  it('stages a committed image into Video Studio from job, split, and generate_image tiles', async () => {
    const imgRef: ImageAttachmentRef = {
      attachmentId: 'sha256:tile-1' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png',
      bytes: 16,
      width: 512,
      height: 512,
      name: 'hero.png',
    }
    const generateVideoFromImage = vi.fn(async () => undefined)
    const loadImage = vi.fn(async () => 'blob:tile-1')

    render(
      <>
        <Image2JobNode
          {...standard}
          inspectCall={undefined}
          openFile={() => undefined}
          forkAt={() => undefined}
          useTurnData={() => undefined}
          useDisclosure={() => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined })}
          useGroupAction={() => { throw new Error('unused group action') }}
          node={{
            key: 'k1' as never,
            kind: 'image2-job',
            id: 'j1',
            target: 'chat',
            anchorSeq: 1 as never,
            location: { kind: 'session' },
            visibility: 'visible',
            data: {
              jobId: 'j1' as never,
              prompt: '运动水杯',
              aspectRatio: '1:1',
              variants: 1,
              status: 'completed',
              settledOnce: true,
              snapshot: {
                slots: [{ index: 0, status: 'succeeded', attempt: 1, image: imgRef }],
                succeeded: 1,
                failed: 0,
                stopped: false,
                model: 'gpt-image-2.5',
              },
            },
          }}
          loadImage={loadImage}
          retrySlot={vi.fn()}
          regenerate={vi.fn()}
          reedit={vi.fn(async () => ({ kind: 'filled' as const, skippedReferences: 0 }))}
          useAsReference={vi.fn(async () => undefined)}
          generateVideoFromImage={generateVideoFromImage}
          saveTemplate={vi.fn(async () => undefined)}
          split={{ detectPanels: vi.fn(async () => []), splitPanels: vi.fn(async () => undefined) }}
          t={t}
        />
        <Image2SplitNode
          {...standard}
          inspectCall={undefined}
          openFile={() => undefined}
          forkAt={() => undefined}
          useTurnData={() => undefined}
          useDisclosure={() => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined })}
          useGroupAction={() => { throw new Error('unused group action') }}
          node={{
            key: 'k2' as never,
            kind: 'image2-split',
            id: 'sp1',
            target: 'chat',
            anchorSeq: 2 as never,
            location: { kind: 'session' },
            visibility: 'visible',
            data: {
              splitId: 'sp1' as never,
              source: imgRef,
              panels: [imgRef],
            },
          }}
          loadImage={loadImage}
          useAsReference={vi.fn(async () => undefined)}
          generateVideoFromImage={generateVideoFromImage}
          split={{ detectPanels: vi.fn(async () => []), splitPanels: vi.fn(async () => undefined) }}
          t={t}
        />
        <GenerateImageRow
          {...standard}
          callId="c1"
          toolName="generate_image"
          phase="result"
          openFile={vi.fn()}
          useDisclosure={() => ({ expanded: false, setExpanded: () => undefined, toggle: () => undefined })}
          block={{
            kind: 'tool-result',
            seq: 3 as never,
            time: 1,
            callId: 'c1',
            callTime: 1,
            name: 'generate_image',
            args: {} as never,
            call: { name: 'generate_image', argsRaw: '{"prompt":"海报"}' },
            content: [],
            isError: false,
            meta: {
              aspectRatio: '1:1',
              variants: 1,
              images: [imgRef],
              failedSlots: [],
            },
            subCalls: [],
          }}
          loadImage={loadImage}
          useAsReference={vi.fn(async () => undefined)}
          generateVideoFromImage={generateVideoFromImage}
          t={t}
        />
      </>,
    )

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '生成视频：hero.png' })).toHaveLength(3)
    })
    for (const button of screen.getAllByRole('button', { name: '生成视频：hero.png' })) {
      fireEvent.click(button)
    }
    expect(generateVideoFromImage).toHaveBeenCalledTimes(3)

    const registered: Array<{ name: string; inject?: (id: SessionId) => Record<string, unknown> }> = []
    applyBrowser({
      effect: (fn: () => unknown) => { fn() },
      plugin: vi.fn(),
      locale: { register: () => () => undefined, bind: () => t },
      slots: {
        inject: (_name: string, fn: () => unknown) => fn(),
        register: (opts: typeof registered[number]) => { registered.push(opts); return () => undefined },
      },
      conversation: {
        resolveImage: vi.fn(async () => 'blob:1'),
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      },
      get: () => undefined,
    } as never)
    const toolFace = registered[0]?.inject?.(sid) as { generateVideoFromImage: (img: ImageAttachmentRef) => Promise<void> }
    await toolFace.generateVideoFromImage(imgRef)

    const composerRegistered: Array<{ name: string; inject?: (id: SessionId) => Record<string, unknown> }> = []
    applyComposer({
      effect: (fn: () => unknown) => { fn() },
      get: () => ({ registerSource: () => () => undefined }),
      locale: { bind: () => t },
      uiConversation: { events: { register: () => () => undefined } },
      slots: {
        inject: (_name: string, fn: () => unknown) => fn(),
        register: (opts: typeof composerRegistered[number]) => { composerRegistered.push(opts); return () => undefined },
      },
      conversation: {
        attachmentPresentation: { set: vi.fn() },
        toolFocus: { set: vi.fn(), storeFor: () => createSnapshotStore(null), registerMode: () => () => undefined },
        toolPlaceholder: { set: vi.fn() },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
        registerSubmitInterceptor: vi.fn(),
        serializeDraftAttachments: vi.fn(),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        resolveImage: vi.fn(async () => 'blob:wb'),
        createDrafts: vi.fn(),
        resolveDraftAttachments: () => [],
        input: { for: vi.fn() },
      },
      remote: { $on: () => () => undefined, image2: {} },
      sessions: { scope: () => ({ effect: () => () => undefined }) },
    } as never)
    const wbEntry = composerRegistered.find(entry => entry.name === 'conversation.input.workbench')
    const wbFace = wbEntry?.inject?.(sid) as { loadImage: (img: ImageAttachmentRef, v: 'display') => Promise<string> }
    await expect(wbFace.loadImage(imgRef, 'display')).resolves.toBe('blob:wb')
    const leftEntry = composerRegistered.find(entry => entry.name === 'conversation.input.left')
    const leftFace = leftEntry?.inject?.(sid) as { openSubjectPanel: () => void }
    leftFace.openSubjectPanel()
    for (const nodeEntry of composerRegistered.filter(entry => entry.name === 'conversation.chat.node')) {
      const nodeFace = nodeEntry.inject?.(sid) as { generateVideoFromImage: (img: ImageAttachmentRef) => Promise<void> }
      await nodeFace.generateVideoFromImage(imgRef)
    }
  })
})
