// @vitest-environment jsdom
/**
 * Image2 composer-mode: chip toggle and Send interceptor, template dock,
 * structured dual slots, job Node stop/gallery, history reuse, prompt handoff.
 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConversationMatch } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Image2HistoryItem, Image2JobId, Image2JobSnapshot, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'
import { apply as applyComposer, inject as composerInject } from '../src/client/composer.ts'
import { Image2Chip, type Image2ChipProps } from '../src/client/Image2Chip.tsx'
import { Image2Dock, type Image2DockProps } from '../src/client/Image2Dock.tsx'
import { Image2JobNode, type Image2JobNodeProps } from '../src/client/Image2JobNode.tsx'
import { Image2UsePrompt, type Image2UsePromptProps } from '../src/client/Image2UsePrompt.tsx'
import { tileSize } from '../src/client/ImageGallery.tsx'
import { RatioGlyph } from '../src/client/RatioGlyph.tsx'
import { StructuredAttachments } from '../src/client/StructuredAttachments.tsx'
import { image2AspectRatioOf } from '../src/client/constants.ts'
import { image2JobDefinition } from '../src/client/image2-job-definition.ts'
import { image2SplitDefinition } from '../src/client/image2-split-definition.ts'
import { zh } from '../src/client/locales.ts'
import { createImage2Store } from '../src/client/stores.ts'
import { applyImage2Template, image2Template } from '../src/client/templates.ts'

type RegisterCall = [{
  name: string
  key?: string
  label?: () => string
  inject?: (sessionId: string) => unknown
  select?: (owner: { presentation: { kind: string } }) => true | null
}, unknown]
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
function makeSavedTemplates(state: { items?: readonly unknown[]; order?: readonly string[] } = {}) {
  return (select: (value: unknown) => unknown): unknown =>
    select({ items: state.items ?? [], order: state.order ?? [], loaded: true })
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
  it('injects remote.image2 and registers chip, dock, attachments, node, handoff', () => {
    expect(composerInject).toEqual([
      'slots', 'remote', 'remote.image2', 'conversation', 'uiConversation', 'locale', 'sessions',
      'inputTriggers',
    ])
    const register = vi.fn(() => () => undefined)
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
      remote: { image2: { generate: vi.fn(), list: vi.fn(), setFavorite: vi.fn(), delete: vi.fn(), cancel: vi.fn() } },
      sessions: { scope: vi.fn() },
    } as never)
    expect(uiConversation.events.register).toHaveBeenCalledWith(image2JobDefinition)
    expect(uiConversation.events.register).toHaveBeenCalledWith(image2SplitDefinition)
    const calls = register.mock.calls as unknown as RegisterCall[]
    const names = calls.map(([options]) => options.name)
    expect(names).toEqual([
      'conversation.input.left',
      'conversation.input.dock',
      'conversation.input.attachments.structured',
      'conversation.chat.node',
      'conversation.chat.node',
      'tool.call.imagePrompt.actions',
    ])
    // The tool row projects this label for menus that never mount the entry.
    expect(calls[0]?.[0].label?.()).toBe('生成图片')
  })

  it('resolves dock image reads through the conversation image seam', async () => {
    const register = vi.fn(() => () => undefined)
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
      remote: { image2: { generate: vi.fn(), list: vi.fn(), setFavorite: vi.fn(), delete: vi.fn(), cancel: vi.fn() } },
      sessions: { scope: vi.fn() },
    } as never)
    const calls = register.mock.calls as unknown as RegisterCall[]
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
    const register = vi.fn(() => () => undefined)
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
      remote: { image2: { generate: vi.fn(), list: vi.fn(), setFavorite: vi.fn(), delete: vi.fn(), cancel: vi.fn() } },
      sessions: { scope: vi.fn() },
      locale: { bind: () => t },
    } as never)
    const calls = register.mock.calls as unknown as RegisterCall[]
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
    const handoff = calls[5]?.[0].inject?.('s1') as { setFocus: () => void }
    handoff.setFocus()
    expect(setToolFocus).toHaveBeenLastCalledWith('s1', 'image2', { hidesModelSeat: true })
  })
})

describe('Image2Chip', () => {
  it('toggles focus, drives params, publishes generate placeholder, and intercepts Send', async () => {
    const store = makeStore('chip-toggle')
    const setPresentation = vi.fn()
    const setPlaceholder = vi.fn()
    let interceptor: ((request: {
      text: string
      draftText: string
      references: readonly unknown[]
      attachmentIds: readonly string[]
    }) => Promise<{ kind: string } | null>) | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    const releaseDraftAttachment = vi.fn()
    const setSubjectBlock = vi.fn()
    const setDraft = vi.fn()
    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      return <Image2Chip {...{
        useStore: store.useStore,
        useProjection: () => undefined,
        actions: store.actions,
        inputActions: { setDraft },
        useToolFocus: (select: (id: string | null) => string | null): string | null => select(focusedId),
        useToolRoster: (select: (list: readonly { id: string; label: string }[]) => unknown): unknown =>
          select(TOOLS),
        useInput: (select: (state: { attachmentIds: readonly string[] }) => unknown): unknown =>
          select({ attachmentIds: [] as readonly string[] }),
        focusedId,
        setFocus: setFocusedId,
        setPlaceholder,
        setPresentation,
        registerSubmitInterceptor: (fn: typeof interceptor) => {
          interceptor = fn
          return () => { interceptor = undefined }
        },
        releaseDraftAttachment,
        imageAttachmentIds: (ids: readonly string[]) => ids,
        setSubjectBlock,
        dropSubjectsOfImage: vi.fn(),
        endSubjectSend: vi.fn(),
        useSavedTemplates: makeSavedTemplates(),
        loadImage: async () => 'blob:card',
        submit,
        t,
      } as unknown as Image2ChipProps} />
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
    expect(screen.queryByRole('button', { name: '同时出参考模型（额外 4 个）' })).toBeNull()
    expect(document.querySelector('[class*="referenceBadge"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const referenceModelsToggle = screen.getByRole('menuitem', { name: '同时出参考 · +4' })
    expect(referenceModelsToggle.textContent).toBe('同时出参考 · +4')
    fireEvent.click(referenceModelsToggle)
    expect(store.getState().includeReferenceModels).toBe(true)
    expect(document.querySelector('[class*="referenceBadge"]')?.textContent).toBe('+4')
    // Toggle stays in the open model menu and shows as selected.
    expect(screen.getByRole('menuitem', { name: '同时出参考 · +4' }).className).toMatch(/selected/)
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
    // Two model names, never a vendor variant id.
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent))
      .toEqual(['GPT Image 2.5', 'GPT Image 2.5 Sunburst', '同时出参考 · +4'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['标准'])
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5 Sunburst' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' })
    fireEvent.click(screen.getByRole('button', { name: '清晰度' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['高清 2K', '高清 4K'])
    fireEvent.click(screen.getByRole('menuitem', { name: '高清 4K' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    const sunburstRow = screen.getByRole('menuitem', { name: 'GPT Image 2.5 Sunburst' })
    fireEvent.mouseEnter(sunburstRow.parentElement as HTMLElement)
    expect(screen.getAllByRole('menuitem', { name: /^(低|中|高|超高|极致)$/ }).map(item => item.textContent))
      .toEqual(['低', '中', '高', '超高', '极致'])
    fireEvent.click(screen.getByRole('menuitem', { name: '高' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', effort: 'high' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5', quality: 'standard' })
    fireEvent.click(screen.getByRole('button', { name: '模型' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'GPT Image 2.5 Sunburst' }))
    expect(store.getState().model).toEqual({ model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' })
    fireEvent.click(screen.getByRole('button', { name: '生成模板' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /电商详情页/ }))
    expect(store.getState().templateId).toBe('tpl-ecommerce')
    expect(setDraft).toHaveBeenCalledWith('生成这个产品的电商详情页')
    fireEvent.click(screen.getByRole('button', { name: '生成模板' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '历史' }))
    expect(store.getState().historyOpen).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '退出生成图片模式' }))
    expect(screen.getByRole('button', { name: '打开生成图片模式' })).toBeTruthy()
    expect(setPlaceholder).toHaveBeenCalledWith(null)
    fireEvent.click(screen.getByRole('button', { name: '打开生成图片模式' }))
    await expect(interceptor?.({ text: '一只猫', draftText: '一只猫', references: [], attachmentIds: [] }))
      .resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenCalledWith({
      prompt: '一只猫',
      draftText: '一只猫',
      references: [],
      imageIds: [],
      model: { model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '2K', effort: 'high' },
      includeReferenceModels: true,
      aspectRatio: '4:3',
      variants: 8,
    })
    // Subjects follow the chip's own focus and template.
    expect(setSubjectBlock).toHaveBeenCalledWith(undefined)
    // One accepted run retires the template track for the rest of the session.
    expect(store.getState().generated).toBe(true)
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
    let interceptor: ((request: { text: string; attachmentIds: readonly string[] }) => Promise<unknown>) | undefined
    render(<Image2Chip {...{
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: (select: (id: string | null) => string | null): string | null => select(null),
      useToolRoster: (select: (list: readonly { id: string; label: string }[]) => unknown): unknown =>
        select(TOOLS as readonly { id: string; label: string }[]),
      useInput: (select: (state: { attachmentIds: readonly string[] }) => unknown): unknown =>
        select({ attachmentIds: [] as readonly string[] }),
      focusedId: null,
      setFocus: vi.fn(),
      setPlaceholder: vi.fn(),
      setPresentation: vi.fn(),
      registerSubmitInterceptor: (fn: typeof interceptor) => {
        interceptor = fn
        return () => undefined
      },
      releaseDraftAttachment: vi.fn(),
      imageAttachmentIds: (ids: readonly string[]) => ids,
      setSubjectBlock,
      dropSubjectsOfImage: vi.fn(),
      endSubjectSend: vi.fn(),
      useSavedTemplates: makeSavedTemplates(),
      loadImage: async () => 'blob:card',
      submit: vi.fn(),
      t,
    } as unknown as Image2ChipProps} />)
    await expect(interceptor?.({ text: 'x', attachmentIds: [] })).resolves.toBeNull()
    // Out of Image2, subjects have nobody to compile them.
    expect(setSubjectBlock).toHaveBeenCalledWith('inactive')
  })
})

describe('Image2Dock', () => {
  it('prefills a template prompt and restores history without sending', async () => {
    const store = makeStore('dock-history')
    store.actions.setHistoryOpen(true)
    const setDraft = vi.fn()
    const attachImages = vi.fn(async () => undefined)
    const item: Image2HistoryItem = {
      jobId: '00000000-0000-4000-8000-000000000001' as Image2JobId,
      createdAt: 1,
      sessionId: 's1' as Image2HistoryItem['sessionId'],
      prompt: '历史提示',
      generationPrompt: '历史提示',
      model: { model: 'gpt-image-2.5', quality: 'standard' },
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
    render(<Image2Dock {...{
      sessionId: 's1',
      session: { blank: true },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      inputActions: { setDraft },
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => [item],
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages,
      ...dockVerbs(),
      t,
    } as unknown as Image2DockProps} />)
    fireEvent.click(screen.getByRole('button', { name: '电商详情页' }))
    expect(setDraft).toHaveBeenCalledWith('生成这个产品的电商详情页')
    await waitFor(() => { expect(screen.getByText('历史提示')).toBeTruthy() })
    const referenceRegions = document.querySelectorAll('[data-image2-reference-models]')
    expect(referenceRegions).toHaveLength(1)
    expect(referenceRegions[0]?.querySelectorAll('[data-image2-reference-model]')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: '复用参数' }))
    expect(setDraft).toHaveBeenCalledWith('历史提示')
    expect(attachImages).toHaveBeenCalledWith(item.references)
    expect(store.getState()).toMatchObject({
      aspectRatio: '1:1', variants: 2, includeReferenceModels: true, templateId: null, historyOpen: false,
    })
  })
})

describe('Image2Dock template track lifecycle', () => {
  /** Render a dock whose subject-history read settles only when the test says so. */
  const renderLateSubjectRead = () => {
    let settlePicks: ((picks: readonly unknown[]) => void) | undefined
    let failPicks: ((reason: unknown) => void) | undefined
    const pending = new Promise<readonly unknown[]>((resolve, reject) => {
      settlePicks = resolve
      failPicks = reject
    })
    const store = makeStore('dock-subject-panel')
    const dockProps = (panelOpen: boolean) => ({
      sessionId: 's1',
      session: { blank: true },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      inputActions: { setDraft: vi.fn() },
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(panelOpen),
      listReferences: () => [],
      listSubjectHistory: () => pending,
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => [],
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages: vi.fn(),
      ...dockVerbs(),
      t,
    }) as unknown as Image2DockProps
    const { rerender } = render(<Image2Dock {...dockProps(true)} />)
    // The panel closes before the read answers, so the effect's cleanup flips
    // `live` and neither settle arm may write state.
    rerender(<Image2Dock {...dockProps(false)} />)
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
    render(<Image2Dock {...{
      sessionId: 's1',
      session: { blank: true },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => [],
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages: vi.fn(),
      ...dockVerbs(),
      t,
    } as unknown as Image2DockProps} />)
    expect(screen.queryByRole('button', { name: '电商详情页' })).toBeNull()
    await waitFor(() => { expect(screen.getByText('暂无历史')).toBeTruthy() })
  })

  it('never shows the track in an already-ongoing session, even on the first Image2 use', () => {
    // An ongoing Session already offers templates from the chip's own menu;
    // the dock's onboarding track is reserved for a blank Session's first message.
    const store = makeStore('dock-ongoing')
    const { container } = render(<Image2Dock {...{
      sessionId: 's1',
      session: { blank: false },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => [],
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages: vi.fn(),
      ...dockVerbs(),
      t,
    } as unknown as Image2DockProps} />)
    expect(screen.queryByRole('button', { name: '电商详情页' })).toBeNull()
    // The retired track reserves no row above the composer either.
    expect(container.querySelector('[data-session="s1"]')?.getAttribute('data-collapsed')).toBe('true')
  })
})

describe('Image2Dock template management', () => {
  function dockProps(over: Record<string, unknown>, store: ReturnType<typeof makeStore>) {
    return {
      sessionId: 's1',
      session: { blank: true },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      inputActions: { setDraft: vi.fn() },
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => [],
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages: vi.fn(),
      ...dockVerbs(),
      ...over,
      t,
    } as unknown as Image2DockProps
  }

  it('reads the Host templates when the composer takes focus, and shows the saved ones in the track', async () => {
    const store = makeStore('dock-templates')
    const refreshTemplates = vi.fn(async () => undefined)
    render(<Image2Dock {...dockProps({
      refreshTemplates,
      useSavedTemplates: makeSavedTemplates({
        items: [{ id: 's1', createdAt: 1, title: '我的模板', prompt: '我的提示词' }],
        order: ['s1'],
      }),
    }, store)} />)
    await waitFor(() => { expect(refreshTemplates).toHaveBeenCalled() })
    const cards = screen.getByRole('group', { name: '生成模板' }).querySelectorAll('[data-image2-template-card]')
    expect(cards[0]?.getAttribute('data-image2-template-card')).toBe('s1')
    fireEvent.click(screen.getByRole('button', { name: '我的模板' }))
    expect(store.getState().templateId).toBe('s1')
  })

  it('stores an arrangement dragged in the track and re-reads it', async () => {
    const store = makeStore('dock-arrange')
    const setTemplateOrder = vi.fn(async () => undefined)
    const refreshTemplates = vi.fn(async () => undefined)
    render(<Image2Dock {...dockProps({ setTemplateOrder, refreshTemplates }, store)} />)
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData: vi.fn(), getData: () => '' }
    const first = screen.getByRole('button', { name: '电商详情页' })
    const second = screen.getByRole('button', { name: '透明底图' })
    fireEvent.dragStart(second, { dataTransfer })
    fireEvent.dragOver(first, { dataTransfer })
    fireEvent.drop(first, { dataTransfer })
    await waitFor(() => { expect(setTemplateOrder).toHaveBeenCalled() })
    expect((setTemplateOrder.mock.calls[0] as unknown as [readonly string[]])[0].slice(0, 2))
      .toEqual(['tpl-transparent', 'tpl-ecommerce'])
  })

  it('opens the manage dialog from the track and closes it again', async () => {
    const store = makeStore('dock-manage')
    render(<Image2Dock {...dockProps({}, store)} />)
    fireEvent.click(screen.getByRole('button', { name: '管理模板' }))
    expect(store.getState().templatesOpen).toBe(true)
    await waitFor(() => { expect(screen.getByText('管理灵感模板')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '关闭管理模板' }))
    expect(store.getState().templatesOpen).toBe(false)
  })

  it('opens the history dialog from the track heading', async () => {
    const store = makeStore('dock-history-heading')
    render(<Image2Dock {...dockProps({}, store)} />)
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
    render(<Image2Dock {...dockProps({
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(true),
      listSubjectHistory,
    }, store)} />)
    await waitFor(() => { expect(listSubjectHistory).toHaveBeenCalled() })
  })

  it('keeps the track when the Host template read fails, and says so when subject picks cannot be read', async () => {
    const store = makeStore('dock-template-failure')
    const listSubjectHistory = vi.fn(async () => { throw new Error('history down') })
    render(<Image2Dock {...dockProps({
      refreshTemplates: vi.fn(async () => { throw new Error('templates down') }),
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(true),
      listSubjectHistory,
    }, store)} />)
    await waitFor(() => { expect(listSubjectHistory).toHaveBeenCalled() })
    expect(screen.getByRole('button', { name: '电商详情页' })).toBeTruthy()
  })
})

describe('StructuredAttachments', () => {
  it('tracks each template’s image roles in both slots', async () => {
    const store = makeStore('structured-labels')
    render(<StructuredAttachments {...{
      attachments: [], canAcceptDrop: true, presentation: { kind: 'structured' },
      onAddFiles: vi.fn(), onRemoveAttachment: vi.fn(), useStore: store.useStore, t,
    } as unknown as StructuredAttachmentsProps} />)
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
    render(<StructuredAttachments {...{
      attachments: [],
      presentation: { kind: 'structured' },
      useStore: makeStore('structured-test').useStore,
      canAcceptDrop: true,
      onAddFiles,
      onRemoveAttachment: vi.fn(),
      t,
    } as unknown as StructuredAttachmentsProps} />)
    expect(screen.getByRole('button', { name: '参考图' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: '产品图' }).hasAttribute('disabled')).toBe(false)
  })
})

describe('Image2JobNode', () => {
  function jobNode(over: Record<string, unknown>, status: 'running' | 'completed') {
    return {
      node: {
        key: 'k', kind: 'image2-job', id: 'job-1', target: 'chat',
        anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
        data: {
          jobId: 'job-1' as Image2JobId,
          prompt: '一只猫',
          aspectRatio: '9:16',
          variants: 1,
          snapshot,
          status,
          settledOnce: status === 'completed',
        },
      },
      loadImage: vi.fn(async () => 'blob:job'),
      retrySlot: vi.fn(async () => undefined),
      regenerate: vi.fn(async () => undefined),
      useAsReference: vi.fn(async () => undefined),
      saveTemplate: vi.fn(async () => undefined),
      split: { detectPanels: vi.fn(), splitPanels: vi.fn() },
      t,
      ...over,
    } as unknown as Image2JobNodeProps
  }

  it('offers no stop while a job runs — a soft stop the vendor ignores is worse than none', async () => {
    render(<Image2JobNode {...jobNode({}, 'running')} />)
    expect(screen.queryByRole('button', { name: '停止' })).toBeNull()
    expect(screen.queryByRole('button', { name: '重新生成' })).toBeNull()
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })
  })

  it('re-rolls the whole settled batch and re-runs one committed slot in place', async () => {
    const regenerate = vi.fn(async () => undefined)
    const retrySlot = vi.fn(async () => undefined)
    render(<Image2JobNode {...jobNode({ regenerate, retrySlot }, 'completed')} />)
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))
    expect(regenerate).toHaveBeenCalledWith('job-1')
    await waitFor(() => { expect(screen.getByAltText('生成图片')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '重新生成第 1 张' }))
    expect(retrySlot).toHaveBeenCalledWith('job-1', 0)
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
      prompt: '反推提示',
      inputActions: { setDraft },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      setFocus,
      t,
    } as unknown as Image2UsePromptProps} />)
    fireEvent.click(screen.getByRole('button', { name: '用它生图' }))
    expect(setDraft).toHaveBeenCalledWith('反推提示')
    expect(setFocus).toHaveBeenCalledTimes(1)
  })
})

function chipProps(over: Record<string, unknown>) {
  return {
    useToolFocus: (select: (id: string | null) => string | null): string | null => select('image2'),
    useToolRoster: (select: (list: readonly { id: string; label: string }[]) => unknown): unknown =>
      select(TOOLS),
    useInput: (select: (state: { attachmentIds: readonly string[] }) => unknown): unknown =>
      select({ attachmentIds: [] as readonly string[] }),
    setFocus: vi.fn(),
    setPlaceholder: vi.fn(),
    imageAttachmentIds: (ids: readonly string[]) => ids,
    setSubjectBlock: vi.fn(),
    dropSubjectsOfImage: vi.fn(),
    endSubjectSend: vi.fn(),
    useSavedTemplates: makeSavedTemplates(),
    loadImage: async () => 'blob:card',
    ...over,
  } as unknown as Image2ChipProps
}

describe('Image2Chip intercept branches', () => {
  it('rejects a blank prompt, structured dual-slot misses, Remote failures, and thrown errors', async () => {
    const store = makeStore('chip-errors')
    let interceptor: ((request: {
      text: string
      draftText?: string
      references?: readonly unknown[]
      attachmentIds: readonly string[]
    }) => Promise<unknown>) | undefined
    const submit = vi.fn()
    const setPresentation = vi.fn()
    const setSubjectBlock = vi.fn()
    const imageAttachmentIds = vi.fn((ids: readonly string[]) => ids)
    const { unmount } = render(<Image2Chip {...chipProps({
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      setPresentation,
      setSubjectBlock,
      imageAttachmentIds,
      registerSubmitInterceptor: (fn: typeof interceptor) => {
        interceptor = fn
        return () => { interceptor = undefined }
      },
      releaseDraftAttachment: vi.fn(),
      submit,
      t,
    })} />)
    await waitFor(() => { expect(interceptor).toBeDefined() })
    imageAttachmentIds.mockReturnValueOnce([])
    await expect(interceptor?.({ text: '文件', attachmentIds: ['file'] })).resolves.toEqual({
      kind: 'error', text: 'Image2：仅支持图片附件',
    })
    expect(submit).not.toHaveBeenCalled()
    await expect(interceptor?.({ text: '   ', attachmentIds: [] })).resolves.toEqual({
      kind: 'error', text: 'Image2：提示词不能为空',
    })
    store.actions.setTemplateId('tpl-replace-product')
    await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'structured' }) })
    // A structured template refuses subjects outright, so the chip publishes
    // that refusal rather than merely turning candidates off.
    expect(setSubjectBlock).toHaveBeenCalledWith('structured')
    await expect(interceptor?.({ text: '结构化', attachmentIds: ['only-one'] })).resolves.toEqual({
      kind: 'error', text: 'Image2：结构化模板需要恰好两张参考图',
    })
    store.actions.setTemplateId('tpl-scarf-fold')
    await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'rail', maxImages: 5 }) })
    await expect(interceptor?.({ text: '围巾', attachmentIds: [] })).resolves.toEqual({
      kind: 'error', text: 'Image2：此模板需要至少 1 张参考图',
    })
    submit.mockResolvedValueOnce({ ok: true })
    await expect(interceptor?.({ text: '围巾', attachmentIds: ['d1'] })).resolves.toEqual({ kind: 'success' })
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      imageIds: ['d1'],
      variants: 4,
    }))
    const submitArg = submit.mock.calls.at(-1)?.[0] as {
      imageIds: readonly string[]
      variants: number
      baseImages: readonly { mediaType: string }[]
    } | undefined
    expect(submitArg?.baseImages).toEqual(expect.arrayContaining([expect.objectContaining({ mediaType: 'image/jpeg' })]))
    expect(submitArg?.baseImages).toHaveLength(4)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '生成张数' }).disabled).toBe(true)
    submit.mockResolvedValueOnce({ ok: false, message: 'session-not-found' })
    store.actions.setTemplateId(null)
    await waitFor(() => { expect(setPresentation).toHaveBeenCalledWith({ kind: 'rail', maxImages: 6 }) })
    await expect(interceptor?.({ text: '失败', attachmentIds: [] })).resolves.toEqual({
      kind: 'error', text: 'session-not-found',
    })
    submit.mockRejectedValueOnce(new Error('vendor down'))
    await expect(interceptor?.({ text: '抛错', attachmentIds: [] })).resolves.toEqual({
      kind: 'error', text: 'vendor down',
    })
    submit.mockRejectedValueOnce('boom')
    await expect(interceptor?.({ text: '字符串', attachmentIds: [] })).resolves.toEqual({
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
      registerSubmitInterceptor: (fn: typeof interceptor) => {
        second = fn
        return () => undefined
      },
      releaseDraftAttachment,
      submit,
      t,
    })} />)
    await expect(second?.({ text: '带图', draftText: '带图', references: [], attachmentIds: ['d1'] }))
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
    let interceptor: ((request: { text: string; attachmentIds: readonly string[] }) => Promise<unknown>) | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    const setPresentation = vi.fn()
    render(<Image2Chip {...chipProps({
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      setPresentation,
      registerSubmitInterceptor: (fn: typeof interceptor) => {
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
    await expect(interceptor?.({ text: '  ', attachmentIds: ['a', 'b'] })).resolves.toEqual({ kind: 'success' })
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
    const { rerender } = render(<Image2Dock {...{
      sessionId: 's1',
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(false),
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => [],
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages: vi.fn(),
      ...dockVerbs(),
      t,
    } as unknown as Image2DockProps} />)
    expect(screen.queryByRole('list')).toBeNull()
    rerender(<Image2Dock {...{
      sessionId: 's1',
      session: { blank: true },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => { throw new Error('history down') },
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages: vi.fn(),
      ...dockVerbs(),
      t,
    } as unknown as Image2DockProps} />)
    fireEvent.click(screen.getByRole('button', { name: '电商详情页' }))
    expect(store.getState().templateId).toBe('tpl-ecommerce')
    store.actions.setHistoryOpen(true)
    await waitFor(() => { expect(screen.getByText('history down')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(store.getState().historyOpen).toBe(false)

    const setFavorite = vi.fn(async () => undefined)
    const deleteJob = vi.fn(async () => undefined)
    const attachImages = vi.fn(async () => undefined)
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
    rerender(<Image2Dock {...{
      sessionId: 's1',
      session: { blank: true },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      inputActions: { setDraft: vi.fn() },
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => [item],
      setFavorite,
      deleteJob,
      attachImages,
      ...dockVerbs(),
      t,
    } as unknown as Image2DockProps} />)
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
    expect(store.getState().aspectRatio).toBe('16:9')
    await waitFor(() => {
      expect(attachImages).toHaveBeenCalledWith([snapshot.slots[0]?.image])
    })
    store.actions.setHistoryOpen(true)
    await waitFor(() => { expect(screen.getByText('再生成')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '电影感三联剧照' }))
    expect(store.getState().aspectRatio).toBe('16:9')
  })

  it('shows the empty history copy and stringifies non-Error list failures', async () => {
    const store = makeStore('dock-empty')
    store.actions.setHistoryOpen(true)
    render(<Image2Dock {...{
      sessionId: 's1',
      session: { blank: true },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => { throw 'offline' },
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages: vi.fn(),
      ...dockVerbs(),
      t,
    } as unknown as Image2DockProps} />)
    await waitFor(() => { expect(screen.getByText('offline')).toBeTruthy() })
    cleanup()
    store.actions.setHistoryOpen(true)
    render(<Image2Dock {...{
      sessionId: 's1',
      session: { blank: true },
      useStore: store.useStore,
      useProjection: () => undefined,
      actions: store.actions,
      useToolFocus: makeFocus(true),
      useSubjectPanel: (select: (open: boolean) => unknown): unknown => select(false),
      listReferences: () => [],
      listSubjectHistory: async () => [],
      loadImage: async () => 'blob:x',
      createSubject: vi.fn(),
      closeSubjectPanel: vi.fn(),
      listHistory: async () => [],
      setFavorite: vi.fn(),
      deleteJob: vi.fn(),
      attachImages: vi.fn(),
      ...dockVerbs(),
      t,
    } as unknown as Image2DockProps} />)
    await waitFor(() => { expect(screen.getByText('暂无历史')).toBeTruthy() })
  })
})

describe('StructuredAttachments filling', () => {
  it('fills slot 0 then slot 1, replaces, and removes', () => {
    const onAddFiles = vi.fn()
    const onRemoveAttachment = vi.fn()
    const file0 = new File([Uint8Array.of(1)], 'product.png', { type: 'image/png' })
    const file1 = new File([Uint8Array.of(2)], 'scene.png', { type: 'image/png' })
    const { rerender, container } = render(<StructuredAttachments {...{
      attachments: [],
      presentation: { kind: 'structured' },
      useStore: makeStore('structured-test').useStore,
      canAcceptDrop: true,
      onAddFiles,
      onRemoveAttachment,
      t,
    } as unknown as StructuredAttachmentsProps} />)
    fireEvent.click(screen.getByRole('button', { name: '产品图' }))
    const inputs = container.querySelectorAll('input[type="file"]')
    fireEvent.change(inputs[0]!, { target: { files: [file0] } })
    expect(onAddFiles).toHaveBeenCalledWith([file0])
    rerender(<StructuredAttachments {...{
      attachments: [{
        kind: 'image', id: 'd0', file: file0, previewUrl: 'blob:0',
      }],
      presentation: { kind: 'structured' },
      useStore: makeStore('structured-test').useStore,
      canAcceptDrop: true,
      onAddFiles,
      onRemoveAttachment,
      t,
    } as unknown as StructuredAttachmentsProps} />)
    fireEvent.change(container.querySelectorAll('input[type="file"]')[1]!, { target: { files: [file1] } })
    expect(onAddFiles).toHaveBeenLastCalledWith([file1])
    rerender(<StructuredAttachments {...{
      attachments: [
        { kind: 'image', id: 'd0', file: file0, previewUrl: 'blob:0' },
        { kind: 'image', id: 'd1', file: file1, previewUrl: 'blob:1' },
      ],
      presentation: { kind: 'structured' },
      useStore: makeStore('structured-test').useStore,
      canAcceptDrop: true,
      onAddFiles,
      onRemoveAttachment,
      t,
    } as unknown as StructuredAttachmentsProps} />)
    fireEvent.click(screen.getAllByRole('button', { name: '移除' })[0]!)
    expect(onRemoveAttachment.mock.calls).toEqual([['d1'], ['d0']])
    onRemoveAttachment.mockClear()
    fireEvent.change(container.querySelectorAll('input[type="file"]')[0]!, { target: { files: [] } })
    fireEvent.change(container.querySelectorAll('input[type="file"]')[0]!, { target: { files: [file0] } })
    expect(onRemoveAttachment.mock.calls).toEqual([['d1'], ['d0']])
    expect(onAddFiles).toHaveBeenLastCalledWith([file0, file1])
    rerender(<StructuredAttachments {...{
      attachments: [{ kind: 'image', id: 'd0', file: file0, previewUrl: 'blob:0' }],
      presentation: { kind: 'structured' },
      useStore: makeStore('structured-test').useStore,
      canAcceptDrop: false,
      onAddFiles,
      onRemoveAttachment,
      t,
    } as unknown as StructuredAttachmentsProps} />)
    fireEvent.change(container.querySelectorAll('input[type="file"]')[0]!, { target: { files: [file0] } })
  })
})

describe('Image2JobNode readings', () => {
  const renderJob = (over: Record<string, unknown>, props: Record<string, unknown> = {}) => render(<Image2JobNode {...{
    node: {
      key: 'k', kind: 'image2-job', id: 'job-1', target: 'chat',
      anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
      data: {
        settledOnce: over.status === 'completed',
        ...over,
      },
    },
    loadImage: vi.fn(async () => 'blob:job'),
    cancel: vi.fn(async () => undefined),
    useAsReference: vi.fn(async () => undefined),
    t,
    ...props,
  } as unknown as Image2JobNodeProps} />)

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

  it('keeps four reference results in one collapsed region beside a multi-slot result', async () => {
    const useAsReference = vi.fn(async () => undefined)
    const references = [
      ['gpt-image-2', 'succeeded'],
      ['nano-banana-fast', 'succeeded'],
      ['nano-banana-2-lite', 'succeeded'],
      ['nano-banana-2', 'succeeded'],
    ].map(([model], index) => ({
      model,
      status: 'succeeded',
      image: {
        attachmentId: `sha256:reference-${String(index)}`,
        mediaType: 'image/png', bytes: 3, width: 64, height: 64,
      },
    }))
    const view = renderJob({
      jobId: 'job-1', prompt: '组图', aspectRatio: '1:1', variants: 2,
      snapshot: {
        slots: [
          { index: 0, status: 'succeeded', attempt: 1, image: { ...snapshot.slots[0]!.image!, attachmentId: 'sha256:main-0' } },
          { index: 1, status: 'succeeded', attempt: 1, image: { ...snapshot.slots[0]!.image!, attachmentId: 'sha256:main-1' } },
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
    fireEvent.click(region.querySelector('summary') as HTMLElement)
    expect(region.querySelector('h3')).toBeNull()
    await waitFor(() => { expect(region.querySelectorAll('img')).toHaveLength(4) })
    const thumbs = region.querySelectorAll('[class*="thumb"]')
    expect(thumbs).toHaveLength(4)
    expect(region.querySelectorAll('[data-image2-reference-model] img')).toHaveLength(4)
    const continueBtn = region.querySelector('[data-image2-reference-continue="gpt-image-2"]') as HTMLButtonElement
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
          { model: 'nano-banana-fast', status: 'succeeded', image: snapshot.slots[0]?.image },
          { model: 'nano-banana-2-lite', status: 'failed', error: '额度不足', errorSource: 'local' },
          { model: 'nano-banana-2', status: 'succeeded', image: snapshot.slots[0]?.image },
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
          { model: 'gpt-image-2', status: 'succeeded', image: snapshot.slots[0]?.image },
          { model: 'nano-banana-fast', status: 'succeeded', image: snapshot.slots[0]?.image },
          { model: 'nano-banana-2-lite', status: 'failed', error: '额度不足', errorSource: 'local' },
          { model: 'nano-banana-2', status: 'succeeded', image: snapshot.slots[0]?.image },
        ],
      },
      status: 'completed',
    })
    expect(document.querySelector('[data-image2-reference-models] summary')?.textContent)
      .toBe('参考模型 · 3/4 成功 · 1 失败')
  })
})

describe('Image2 mode store defaults', () => {
  it('starts with includeReferenceModels off (no +4 until the user opts in)', () => {
    const store = makeStore(`defaults-${String(Math.random())}`)
    expect(store.getState().includeReferenceModels).toBe(false)
  })
})

describe('Image2 slot tiles', () => {

  const renderSlots = (data: Record<string, unknown>) => render(<Image2JobNode {...{
    node: {
      key: 'k', kind: 'image2-job', id: 'job-1', target: 'chat',
      anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
      data: {
        settledOnce: data.status === 'completed',
        ...data,
      },
    },
    loadImage: vi.fn(async () => 'blob:job'),
    cancel: vi.fn(async () => undefined),
    t,
  } as unknown as Image2JobNodeProps} />)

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
            image: { attachmentId: 'sha256:a', mediaType: 'image/png', bytes: 3, width: 64, height: 64 },
          },
          {
            index: 1, status: 'succeeded', attempt: 1,
            image: { attachmentId: 'sha256:b', mediaType: 'image/png', bytes: 3, width: 64, height: 64 },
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
  const renderJob = (data: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    render(<Image2JobNode {...{
      node: {
        key: 'k', kind: 'image2-job', id: 'job-1', target: 'chat',
        anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
        data: {
          settledOnce: data.status === 'completed',
          ...data,
        },
      },
      loadImage: vi.fn(async () => 'blob:job'),
      cancel: vi.fn(async () => undefined),
      retrySlot: vi.fn(async () => undefined),
      useAsReference: vi.fn(async () => undefined),
      t,
      ...over,
    } as unknown as Image2JobNodeProps} />)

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
    const jobProps = (jobId: string, name: string, attachmentId: string) => ({
      node: {
        key: jobId, kind: 'image2-job', id: jobId, target: 'chat',
        anchorSeq: 1, location: { kind: 'unresolved' }, visibility: 'visible',
        data: {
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
          settledOnce: true,
        },
      },
      loadImage: vi.fn(async () => `blob:${jobId}`),
      cancel: vi.fn(async () => undefined),
      retrySlot: vi.fn(async () => undefined),
      useAsReference: vi.fn(async () => undefined),
      t,
    } as unknown as Image2JobNodeProps)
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
    const register = vi.fn((_options: unknown, _component: unknown) => () => undefined)
    const slots = { inject: vi.fn((_name: string, callback: () => unknown) => callback()), register }
    const set = vi.fn()
    const registerSubmitInterceptor = vi.fn(() => () => undefined)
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
    const generate = vi.fn(async (): Promise<{
      ok: boolean
      value?: object
      error?: { code: string; message?: string }
    }> => ({ ok: true, value: {} }))
    const list = vi.fn()
    const setFavorite = vi.fn()
    const deleteRemote = vi.fn()
    const regenerate = vi.fn()
    const retrySlot = vi.fn()
    const listTemplates = vi.fn(async () => ({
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
        image2: {
          generate, list, setFavorite, delete: deleteRemote, regenerate, retrySlot,
          listTemplates, saveTemplate, renameTemplate, deleteTemplate, setTemplateOrder,
        },
      },
      sessions: { scope: vi.fn(() => ({ effect: vi.fn() })) },
      locale: { bind: () => t },
    } as never)
    type Inject = (sessionId: string) => {
      setPresentation: (presentation: unknown) => void
      registerSubmitInterceptor: (interceptor: unknown) => () => void
      releaseDraftAttachment: (id: string) => void
      submit: (request: unknown) => Promise<{ ok: boolean; message?: string }>
      listHistory: () => Promise<unknown>
      setFavorite: (jobId: string, favorite: boolean) => Promise<void>
      deleteJob: (jobId: string) => Promise<void>
      attachImages: (refs: readonly ImageAttachmentRef[]) => Promise<void>
      loadImage: (attachment: ImageAttachmentRef, variant: string) => Promise<string>
      regenerate: (jobId: string) => Promise<void>
      retrySlot: (jobId: string, index: number, model?: Image2ModelSelection) => Promise<void>
      useAsReference: (images: readonly ImageAttachmentRef[]) => Promise<void>
    }
    const left = ((register.mock.calls as RegisterCall[])[0]?.[0] as unknown as { inject: Inject }).inject('s1')
    left.setPresentation({ kind: 'rail', maxImages: 6 })
    expect(set).toHaveBeenCalledWith('s1', { kind: 'rail', maxImages: 6 })
    left.registerSubmitInterceptor(vi.fn())
    expect(registerSubmitInterceptor).toHaveBeenCalled()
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
    })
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
    expect((generate.mock.calls.at(-1) as unknown[] | undefined)?.[0]).not.toHaveProperty('slotMasterCount')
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

    const dock = ((register.mock.calls as RegisterCall[])[1]?.[0] as unknown as { inject: Inject }).inject('s1')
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
        image2: {
          generate, list, setFavorite, delete: deleteRemote, regenerate, retrySlot,
          listTemplates, saveTemplate, renameTemplate, deleteTemplate, setTemplateOrder,
        },
      },
      sessions: { scope },
      locale: { bind: () => t },
    } as never)
    const orphanDock = ((register.mock.calls as RegisterCall[])[1]?.[0] as unknown as { inject: Inject }).inject('s2')
    await orphanDock.attachImages([ref])
    expect(scope).toHaveBeenCalled()

    const attachments = (register.mock.calls as RegisterCall[]).find(([options]) =>
      options.name === 'conversation.input.attachments.structured')?.[0]
    expect(attachments).toBeDefined()

    const node = (register.mock.calls as RegisterCall[]).find(([options]) =>
      options.name === 'conversation.chat.node')?.[0] as unknown as { inject: Inject }
    const face = node.inject('s1')
    await face.loadImage(ref, 'display')
    regenerate.mockResolvedValueOnce({ ok: false, error: { code: 'session-not-found' } })
    await expect(face.regenerate('job-1')).rejects.toThrow('session-not-found')
    regenerate.mockResolvedValueOnce({ ok: true, value: { ok: true, value: { jobId: 'job-2' } } })
    await face.regenerate('job-1')
    expect(regenerate).toHaveBeenLastCalledWith({ sessionId: 's1', jobId: 'job-1' })
    retrySlot.mockResolvedValueOnce({ ok: false, error: { code: 'slot-not-found' } })
    await expect(face.retrySlot('job-1', 1)).rejects.toThrow('slot-not-found')
    retrySlot.mockResolvedValueOnce({ ok: true, value: { jobId: 'job-1' } })
    await face.retrySlot('job-1', 1)
    expect(retrySlot).toHaveBeenLastCalledWith({ sessionId: 's1', jobId: 'job-1', index: 1 })
    // A downgrade retry forwards its model override; an ordinary retry omits it.
    retrySlot.mockResolvedValueOnce({ ok: true, value: { jobId: 'job-1' } })
    await face.retrySlot('job-1', 1, { model: 'gpt-image-2.5', quality: 'standard' })
    expect(retrySlot).toHaveBeenLastCalledWith({
      sessionId: 's1', jobId: 'job-1', index: 1, model: { model: 'gpt-image-2.5', quality: 'standard' },
    })
    await face.useAsReference([ref])
    expect(addAttachments).toHaveBeenLastCalledWith(['d1'])
  })
})

describe('stores and templates', () => {
  it('pins the design-to-photo editing instructions', async () => {
    await expect(`${image2Template('tpl-design-to-photo')!.prompt}\n`)
      .toMatchFileSnapshot('./expected/design-to-photo-prompt.expected.txt')
  })

  it('requires two ordered images and keeps the selected generation settings', async () => {
    const store = makeStore('design-submit')
    store.actions.setTemplateId('tpl-design-to-photo')
    store.actions.setAspectRatio('4:3')
    store.actions.setVariants(2)
    let interceptor: ((request: { text: string; attachmentIds: readonly string[] }) => Promise<unknown>) | undefined
    const submit = vi.fn(async () => ({ ok: true as const }))
    render(<Image2Chip {...chipProps({
      useStore: store.useStore, actions: store.actions, submit, t, useProjection: () => undefined,
      setPresentation: vi.fn(), releaseDraftAttachment: vi.fn(),
      registerSubmitInterceptor: (fn: typeof interceptor) => {
        interceptor = fn
        return () => undefined
      },
    })} />)
    await waitFor(() => { expect(interceptor).toBeDefined() })
    for (const ids of [[], ['design'], ['design', 'photo', 'extra']]) {
      await expect(interceptor?.({ text: '', attachmentIds: ids }))
        .resolves.toEqual({ kind: 'error', text: t('submit.error.structuredImages') })
    }
    expect(submit).not.toHaveBeenCalled()
    await expect(interceptor?.({ text: '', attachmentIds: ['design', 'photo'] }))
      .resolves.toEqual({ kind: 'success' })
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
    applyImage2Template(image2Template('tpl-triptych')!, { setTemplateId, setAspectRatio, setDraft })
    expect(setAspectRatio).toHaveBeenCalledWith('16:9')
    expect(setDraft).toHaveBeenCalled()
    // The transparent-background template forces a sunburst route with the background flag.
    const setModel = vi.fn()
    applyImage2Template(image2Template('tpl-transparent')!, { setTemplateId, setAspectRatio, setModel, setDraft })
    expect(setModel).toHaveBeenCalledWith({
      model: 'gpt-image-2.5-sunburst', quality: 'hd', size: '4K', background: 'transparent', effort: 'high',
    })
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
      seq: 12,
      time: 0,
      data: {
        jobId: 'job-1' as Image2JobId,
        prompt: '猫',
        aspectRatio: '9:16' as const,
        variants: 1 as const,
        snapshot,
      },
    }
    const match = {
      event, role: 'update' as const, location: { kind: 'unresolved' as const },
    } as unknown as ConversationMatch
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
