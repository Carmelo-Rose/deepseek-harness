// @vitest-environment jsdom
/** Composer logo removal: gating, folder send, and the conversation result card. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComposerAttachment, ComposerSubmitInterceptor, ComposerSubmitRequest, DraftAttachmentId, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  ConversationNodeAssembler, type ConversationViewDefinition, type ConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { LogoRemovalPublication } from '@deepseek-ai/dsh-product-pipeline/types'
import { LogoFolderAttachments, type LogoFolderAttachmentsProps } from '../src/client/LogoFolderAttachments.tsx'
import { LogoRemovalChip, type LogoRemovalChipProps } from '../src/client/LogoRemovalChip.tsx'
import { LogoResultCard } from '../src/client/LogoResultCard.tsx'
import { LOGO_REMOVAL_ORDER, LOGO_REMOVAL_TOOL_ID } from '../src/client/constants.ts'
import { isLogoImage, logoFolders, logoRelativePath, type LogoMaterial } from '../src/client/logo-files.ts'
import { LOGO_MAX_IMAGES, LOGO_REMOVAL_PATH, isLogoRemovalDraft, markLogoRemovalDraft, probeLogoRemoval } from '../src/client/logo-api.ts'
import { logoResultDefinition } from '../src/client/logo-result-definition.ts'
import { fetchLogoRemovalStatus, readLogoRemovalStatus } from '../src/client/logo-status.ts'
import { runLogoRemoval } from '../src/client/logo-submit.ts'
import { startLogoRemoval } from '../src/client/logo-entry.ts'
import { zh } from '../src/client/locales.ts'

const templates: Readonly<Record<string, string>> = zh
const t: TranslateNS<'productPipeline'> = (key, params) => {
  const template = templates[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (whole, name: string) => {
    const value = params[name]
    return typeof value === 'string' || typeof value === 'number' ? `${value}` : whole
  })
}

const SESSION = SessionId('logo-session')
const FIRST = 'folder-a' as DraftAttachmentId
const SECOND = 'folder-b' as DraftAttachmentId

function unused(): never {
  throw new Error('framework seat unused by this chip')
}

function calledUrl(input: Parameters<typeof fetch>[0] | undefined): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  if (input instanceof Request) return input.url
  throw new Error('expected a fetch url')
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function accepted(value: unknown = { id: 'batch-1' }, status = 200): Response {
  return jsonResponse({ ok: true, value }, status)
}

function imageFile(path: string, bytes = 'abcd'): File {
  const name = path.split('/').at(-1) ?? path
  const file = new File([bytes], name, { type: 'image/png' })
  if (path.includes('/')) Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

function material(path: string, id: DraftAttachmentId = path as DraftAttachmentId): LogoMaterial {
  return { id, file: imageFile(path), relativePath: path }
}

function snapshot(over: Partial<LogoRemovalPublication> = {}): LogoRemovalPublication {
  return {
    id: 'batch-1', phase: 'running', outputDir: '/store/batch-1', processCount: 2, estimateMinutes: 1,
    completedCount: 0, totalCount: 3, remainingMinutes: 1, concurrency: 1, secondsPerImage: 60,
    items: [
      { id: 'has', name: 'folder-a/photo.png', verdict: 'has-logo', status: 'queued', ignored: false },
      { id: 'confirm', name: 'folder-b/photo.png', verdict: 'needs-confirm', status: 'pending', ignored: false },
      { id: 'none', name: 'folder-a/plain.png', verdict: 'no-logo', status: 'skipped', ignored: false },
    ],
    ...over,
  }
}

function send(overrides: Partial<ComposerSubmitRequest> = {}): ComposerSubmitRequest {
  return {
    sessionId: SESSION, text: '', draftText: '', references: [], attachmentIds: [],
    mode: 'queue', signal: new AbortController().signal,
    composerFocus: { id: LOGO_REMOVAL_TOOL_ID, direct: true }, ...overrides,
  }
}

function standard() {
  return {
    sessionId: SESSION,
    useContextMenu: contextMenuHook(),
    useSession: unused, useProjection: unused, useConversation: unused, useChat: unused, useTrajectory: unused,
    useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused, usePanelInfo: unused,
    useWorkspaces: unused, useResource: unused, useRemoteAccess: () => true, useAccess: () => true,
    useSessionAccess: () => true, useWorkspaceAccess: () => true,
  }
}

function folderInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][webkitdirectory]')
  if (input === null) throw new Error('folder input was not rendered')
  return input
}

interface ChipHarness {
  readonly props: LogoRemovalChipProps
  readonly run: ReturnType<typeof vi.fn>
  readonly setRun: (next: (files: readonly LogoMaterial[], signal: AbortSignal) => Promise<{ kind: 'success' | 'error'; text?: string }>) => void
  readonly setFocus: ReturnType<typeof vi.fn>
  readonly createDrafts: ReturnType<typeof vi.fn>
  readonly releaseDrafts: ReturnType<typeof vi.fn>
  readonly removeAttachment: ReturnType<typeof vi.fn>
  readonly interceptor: () => ComposerSubmitInterceptor
  setFocusValue: (id: string | null) => void
  setAttachmentIds: (ids: readonly DraftAttachmentId[]) => void
  remember: (id: DraftAttachmentId, file: File) => void
}

function chipHarness(options: {
  focus?: string | null
  maxImages?: number
  addAttachments?: boolean
  attachmentIds?: readonly DraftAttachmentId[]
} = {}): ChipHarness {
  let focus = options.focus ?? null
  const input: InputState = {
    draft: '', attachmentIds: [...(options.attachmentIds ?? [])], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
  }
  const originals = new Map<DraftAttachmentId, File>()
  let interceptor: ComposerSubmitInterceptor | undefined
  const setFocus = vi.fn((id: string | null) => { focus = id })
  const removeAttachment = vi.fn()
  const releaseDrafts = vi.fn()
  let behavior = async (
    _files: readonly LogoMaterial[], _signal: AbortSignal,
  ): Promise<{ kind: 'success' | 'error'; text?: string }> => ({ kind: 'success' })
  const run = vi.fn((files: readonly LogoMaterial[], signal: AbortSignal) => behavior(files, signal))
  const createDrafts = vi.fn((files: readonly File[]) => files.map((file, index) => {
    const id = `picked-${String(index)}-${file.name}` as DraftAttachmentId
    originals.set(id, file)
    return id
  }))
  const inputActions: InputActions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, insertQuote: () => false,
    setDraft: () => undefined, persistDraft: () => undefined, pruneAttachments: () => undefined, submit: () => undefined,
    addAttachments: () => options.addAttachments ?? true,
    removeAttachment,
  }
  const props = {
    ...standard(),
    maxImages: options.maxImages ?? 2,
    setFocus,
    registerSubmitInterceptor: (candidate: ComposerSubmitInterceptor) => {
      interceptor = candidate
      return () => { interceptor = undefined }
    },
    materials: (ids: readonly DraftAttachmentId[]) => ids.flatMap((id) => {
      const file = originals.get(id)
      if (file === undefined || !isLogoImage(file)) return []
      return [{ id, file, relativePath: logoRelativePath(file) }]
    }),
    createDrafts, releaseDrafts, run,
    inputActions,
    useInput: <S,>(select: (state: InputState) => S) => select(input),
    useToolFocus: <S,>(select: (id: string | null) => S) => select(focus),
    registerActivation: () => () => undefined,
    t,
  } satisfies LogoRemovalChipProps
  return {
    props, run, setRun: (next) => { behavior = next }, setFocus, createDrafts, releaseDrafts, removeAttachment,
    interceptor: () => {
      if (interceptor === undefined) throw new Error('submit interceptor was not registered')
      return interceptor
    },
    setFocusValue: (id) => { focus = id },
    setAttachmentIds: (ids) => { input.attachmentIds = [...ids] },
    remember: (id, file) => { originals.set(id, file) },
  }
}

function markedAttachment(id: DraftAttachmentId, path: string): ComposerAttachment {
  const file = imageFile(path)
  markLogoRemovalDraft(file)
  return { id, kind: 'file', file, uploadPolicy: 'manual' }
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('logo file grouping', () => {
  it('keeps jpeg and png and groups the first path segment', () => {
    const jpeg = new File(['a'], 'photo.jpg', { type: '' })
    const typed = new File(['a'], 'scan', { type: 'image/jpeg' })
    const text = new File(['a'], 'notes.txt', { type: 'text/plain' })
    expect(isLogoImage(jpeg)).toBe(true)
    expect(isLogoImage(typed)).toBe(true)
    expect(isLogoImage(text)).toBe(false)
    expect(logoRelativePath(jpeg)).toBe('photo.jpg')
    const nested = imageFile('甲/photo.png')
    expect(logoRelativePath(nested)).toBe('甲/photo.png')
    const groups = logoFolders([
      material('甲/photo.png', FIRST), material('甲/plain.png', SECOND), material('loose.png', 'loose' as DraftAttachmentId),
    ])
    expect(groups.map(group => [group.name, group.materials.length])).toEqual([['甲', 2], ['loose.png', 1]])
  })
})

describe('logo removal probe and upload', () => {
  it('hides the chip unless HEAD is 200 and keeps the image ceiling inside the host limit', async () => {
    const signal = new AbortController().signal
    const unavailable = async (status: number) => probeLogoRemoval(async () => new Response(null, { status }), signal)
    expect(await unavailable(401)).toEqual({ available: false, maxImages: LOGO_MAX_IMAGES })
    expect(await unavailable(403)).toEqual({ available: false, maxImages: LOGO_MAX_IMAGES })
    expect(await unavailable(404)).toEqual({ available: false, maxImages: LOGO_MAX_IMAGES })
    expect(await unavailable(503)).toEqual({ available: false, maxImages: LOGO_MAX_IMAGES })
    expect(await probeLogoRemoval(async () => { throw new Error('offline') }, signal)).toEqual({ available: false, maxImages: LOGO_MAX_IMAGES })
    const ready = async (header: string | null) => probeLogoRemoval(async () => new Response(null, {
      status: 200, headers: header === null ? {} : { 'x-dsh-logo-max-images': header },
    }), signal)
    expect(await ready('12')).toEqual({ available: true, maxImages: 12 })
    expect(await ready(null)).toEqual({ available: true, maxImages: LOGO_MAX_IMAGES })
    expect(await ready('600')).toEqual({ available: true, maxImages: LOGO_MAX_IMAGES })
    expect(await ready('0')).toEqual({ available: true, maxImages: LOGO_MAX_IMAGES })
    expect(await ready('abc')).toEqual({ available: true, maxImages: LOGO_MAX_IMAGES })
    expect(await ready('12.5')).toEqual({ available: true, maxImages: LOGO_MAX_IMAGES })
  })

  it('blocks more than the ceiling before any request and uploads relative paths then auto-submits', async () => {
    const post = vi.fn(async () => accepted())
    const signal = new AbortController().signal
    const tooMany = await runLogoRemoval({
      files: [material('甲/a.png', FIRST), material('乙/a.png', SECOND)], sessionId: SESSION, maxImages: 1, signal, post,
    })
    expect(tooMany).toEqual({ ok: false, reason: 'too-many', max: 1 })
    expect(post).not.toHaveBeenCalled()
    const text = new File(['x'], 'notes.txt', { type: 'text/plain' })
    expect(await runLogoRemoval({
      files: [{ id: FIRST, file: text, relativePath: '甲/notes.txt' }], sessionId: SESSION, maxImages: 2, signal, post,
    })).toEqual({ ok: false, reason: 'empty' })
    post.mockResolvedValueOnce(accepted({ id: 'batch-9' }))
    const done = await runLogoRemoval({
      files: [material('folder-a/photo.png', FIRST), material('folder-b/photo.png', SECOND)],
      sessionId: SESSION, maxImages: 2, signal, post,
    })
    expect(done).toEqual({ ok: true })
    const ops = post.mock.calls.map(([url]) => new URL(calledUrl(url), 'http://local').searchParams.get('op'))
    expect(ops).toEqual(['create', 'upload', 'upload', 'prepare', 'auto-submit'])
    const names = post.mock.calls.map(([url]) => new URL(calledUrl(url), 'http://local').searchParams.get('name'))
    expect(names).toEqual([null, 'folder-a/photo.png', 'folder-b/photo.png', null, null])
    const session = new URL(calledUrl(post.mock.calls.at(-1)?.[0]), 'http://local').searchParams.get('session')
    expect(session).toBe(SESSION)
    expect(ops).not.toContain('submit')
  })

  it('reports host and transport failures without calling auto-submit', async () => {
    const signal = new AbortController().signal
    const files = [material('甲/a.png')]
    const failing = vi.fn<typeof fetch>()
    failing.mockResolvedValueOnce(jsonResponse({ ok: false, error: { message: 'disk full' } }, 500))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toEqual({
      ok: false, reason: 'failed', detail: 'disk full',
    })
    failing.mockResolvedValueOnce(new Response('nope', { status: 500 }))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toEqual({
      ok: false, reason: 'http', status: 500,
    })
    failing.mockResolvedValueOnce(jsonResponse({ ok: true, value: {} }))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toEqual({
      ok: false, reason: 'unopened',
    })
    failing.mockResolvedValueOnce(accepted({ id: 'batch-2' }))
    failing.mockResolvedValueOnce(jsonResponse({ ok: false, error: { message: 'rejected name' } }, 400))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toMatchObject({ detail: 'rejected name' })
    const ops = failing.mock.calls.map(([url]) => new URL(calledUrl(url), 'http://local').searchParams.get('op'))
    expect(ops).not.toContain('auto-submit')
    failing.mockReset()
    failing.mockRejectedValueOnce(new Error('reset'))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toMatchObject({ detail: 'reset' })
    failing.mockRejectedValueOnce('down')
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toEqual({
      ok: false, reason: 'transport',
    })
    failing.mockResolvedValueOnce(accepted({ id: 'batch-3' }))
    failing.mockResolvedValueOnce(new Response('not-json', { status: 200 }))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toEqual({
      ok: false, reason: 'http', status: 200,
    })
    failing.mockResolvedValueOnce(jsonResponse({ ok: false }))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toEqual({
      ok: false, reason: 'rejected',
    })
    failing.mockResolvedValueOnce(jsonResponse([]))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toEqual({
      ok: false, reason: 'rejected',
    })
    failing.mockResolvedValueOnce(accepted({ id: 'batch-4' }))
    failing.mockResolvedValueOnce(accepted())
    failing.mockResolvedValueOnce(jsonResponse({ nope: true }, 409))
    expect(await runLogoRemoval({ files, sessionId: SESSION, maxImages: 2, signal, post: failing })).toEqual({
      ok: false, reason: 'http', status: 409,
    })
  })
})

describe('logo removal status', () => {
  it('reads a card snapshot and rejects a body that is not one', () => {
    const value = snapshot()
    expect(readLogoRemovalStatus({ ok: true, value })).toEqual(value)
    expect(readLogoRemovalStatus(null)).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, id: '' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, phase: 'later' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, outputDir: '' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, processCount: '1' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, items: 'nope' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, items: [{ id: 1 }] } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, items: [{ ...value.items[0], verdict: 'maybe' }] } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, items: [{ ...value.items[0], error: 1 }] } })).toBeUndefined()
    const withError = readLogoRemovalStatus({ ok: true, value: { ...value, items: [{ ...value.items[0], error: 'gpu' }] } })
    expect(withError?.items[0]?.error).toBe('gpu')
  })

  it('keeps the last card when status is not a snapshot', async () => {
    const signal = new AbortController().signal
    const fetchImpl = vi.fn<typeof fetch>()
    fetchImpl.mockResolvedValueOnce(jsonResponse({ ok: true, value: snapshot() }))
    expect((await fetchLogoRemovalStatus(fetchImpl, 'batch-1', signal))?.id).toBe('batch-1')
    const statusUrl = calledUrl(fetchImpl.mock.calls[0]?.[0])
    expect(statusUrl).toContain('op=status')
    expect(statusUrl).toContain('batch=batch-1')
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 404 }))
    expect(await fetchLogoRemovalStatus(fetchImpl, 'batch-1', signal)).toBeUndefined()
    fetchImpl.mockRejectedValueOnce(new Error('closed'))
    expect(await fetchLogoRemovalStatus(fetchImpl, 'batch-1', signal)).toBeUndefined()
    fetchImpl.mockResolvedValueOnce(jsonResponse({ ok: true }))
    expect(await fetchLogoRemovalStatus(fetchImpl, 'batch-1', signal)).toBeUndefined()
  })
})

describe('logo removal chip', () => {
  it('stays hidden for another tool and focuses itself from the row', () => {
    const hidden = chipHarness({ focus: 'product-pipeline' })
    const view = render(<LogoRemovalChip {...hidden.props} />)
    expect(screen.queryByRole('button', { name: '批量去 logo' })).toBeNull()
    hidden.setFocusValue(null)
    view.rerender(<LogoRemovalChip {...hidden.props} />)
    fireEvent.click(screen.getByRole('button', { name: '批量去 logo' }))
    expect(hidden.setFocus).toHaveBeenCalledWith(LOGO_REMOVAL_TOOL_ID)
  })

  it('appends folder picks, blocks an oversized batch, and sends only those images', async () => {
    const h = chipHarness({ focus: LOGO_REMOVAL_TOOL_ID })
    const view = render(<LogoRemovalChip {...h.props} />)
    expect(folderInput().hasAttribute('webkitdirectory')).toBe(true)
    fireEvent.change(folderInput(), { target: { files: [imageFile('甲/photo.png'), new File(['x'], 'notes.txt')] } })
    expect(h.createDrafts).toHaveBeenCalledOnce()
    const created = h.createDrafts.mock.calls[0]?.[0] as File[]
    expect(created.map(file => file.name)).toEqual(['photo.png'])
    h.setAttachmentIds(h.createDrafts.mock.results[0]?.value as DraftAttachmentId[])
    view.rerender(<LogoRemovalChip {...h.props} />)
    expect(screen.getByText('已选 1 个文件夹')).toBeTruthy()
    fireEvent.change(folderInput(), { target: { files: [imageFile('乙/photo.png'), imageFile('丙/photo.png')] } })
    expect(screen.getByRole('status').textContent).toBe('图片超过 2 张，请拆成多批再发送')
    expect(h.createDrafts).toHaveBeenCalledOnce()
    fireEvent.change(folderInput(), { target: { files: [new File(['x'], 'notes.txt')] } })
    expect(screen.getByRole('status').textContent).toBe('请选择包含 JPG 或 PNG 的文件夹')

    await act(async () => { await h.interceptor()(send({ attachmentIds: [] })) })
    expect(h.run).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toBe('请选择包含 JPG 或 PNG 的文件夹')
    const ids = [FIRST, SECOND, 'folder-c' as DraftAttachmentId]
    for (const [index, id] of ids.entries()) h.remember(id, imageFile(`夹${String(index)}/photo.png`))
    await act(async () => { await h.interceptor()(send({ attachmentIds: ids })) })
    expect(h.run).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toContain('请拆成多批')
  })

  it('does not start a model turn and clears the folders after a host accept', async () => {
    const h = chipHarness({ focus: LOGO_REMOVAL_TOOL_ID })
    const view = render(<LogoRemovalChip {...h.props} />)
    fireEvent.change(folderInput(), { target: { files: [imageFile('甲/photo.png')] } })
    const ids = h.createDrafts.mock.results[0]?.value as DraftAttachmentId[]
    h.setAttachmentIds(ids)
    view.rerender(<LogoRemovalChip {...h.props} />)
    await act(async () => { await h.interceptor()(send({ attachmentIds: ids })) })
    expect(h.run).toHaveBeenCalledOnce()
    expect(h.removeAttachment).toHaveBeenCalledWith(ids[0])
    expect(h.releaseDrafts).toHaveBeenCalledWith(ids)
    expect(h.setFocus).toHaveBeenCalledWith(null)
    h.setFocusValue(LOGO_REMOVAL_TOOL_ID)
    view.rerender(<LogoRemovalChip {...h.props} />)
    const outcome = h.interceptor()(send({ composerFocus: { id: 'product-pipeline', direct: false } }))
    await expect(outcome).resolves.toBeNull()
  })

  it('shows a host failure and a busy send without falling through', async () => {
    const h = chipHarness({ focus: LOGO_REMOVAL_TOOL_ID })
    let releaseRun: (outcome: { kind: 'success' }) => void = () => undefined
    h.setRun(() => new Promise((resolve) => { releaseRun = resolve }))
    const view = render(<LogoRemovalChip {...h.props} />)
    fireEvent.change(folderInput(), { target: { files: [imageFile('甲/photo.png')] } })
    const ids = h.createDrafts.mock.results[0]?.value as DraftAttachmentId[]
    h.setAttachmentIds(ids)
    view.rerender(<LogoRemovalChip {...h.props} />)
    const first = h.interceptor()(send({ attachmentIds: ids }))
    await expect(h.interceptor()(send({ attachmentIds: ids }))).resolves.toEqual({ kind: 'error', text: '正在处理上一批，请稍候' })
    releaseRun({ kind: 'success' })
    await expect(first).resolves.toEqual({ kind: 'success' })
    h.setFocusValue(LOGO_REMOVAL_TOOL_ID)
    view.rerender(<LogoRemovalChip {...h.props} />)
    h.setRun(async () => ({ kind: 'error', text: 'disk full' }))
    await act(async () => { await h.interceptor()(send({ attachmentIds: ids })) })
    expect(screen.getByRole('status').textContent).toBe('disk full')
    h.setRun(async () => ({ kind: 'error' }))
    let missing: { kind: string; text?: string } | null = null
    await act(async () => { missing = await h.interceptor()(send({ attachmentIds: ids })) })
    expect(missing).toEqual({ kind: 'error', text: '去 logo 没有完成：' })
    expect(screen.getByRole('status').textContent).toBe('去 logo 没有完成：')
    const controller = new AbortController()
    h.setRun(() => {
      controller.abort()
      return Promise.resolve({ kind: 'success' })
    })
    await expect(h.interceptor()(send({ attachmentIds: ids, signal: controller.signal }))).resolves.toEqual({ kind: 'error' })
  })

  it('drops a refused draft, a read failure, and a folder that could not be walked', async () => {
    const refused = chipHarness({ focus: LOGO_REMOVAL_TOOL_ID, addAttachments: false })
    const view = render(<LogoRemovalChip {...refused.props} />)
    fireEvent.change(folderInput(), { target: { files: [imageFile('甲/photo.png')] } })
    expect(refused.releaseDrafts).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toBe('正在处理上一批，请稍候')
    refused.createDrafts.mockImplementation(() => { throw new Error('unreadable') })
    fireEvent.change(folderInput(), { target: { files: [imageFile('乙/photo.png')] } })
    expect(screen.getByRole('status').textContent).toBe('无法读取拖入的文件夹')
    view.unmount()

    const dropped = chipHarness({ focus: LOGO_REMOVAL_TOOL_ID })
    render(<LogoRemovalChip {...dropped.props} />)
    const bare = new Event('drop', { bubbles: true, cancelable: true })
    window.dispatchEvent(bare)
    const typed = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(typed, 'dataTransfer', { value: { types: ['text/plain'], items: [] } })
    window.dispatchEvent(typed)
    expect(dropped.createDrafts).not.toHaveBeenCalled()
    const fileOnly = dropEvent([fileItem(imageFile('甲/a.png'))])
    window.dispatchEvent(fileOnly)
    expect(fileOnly.defaultPrevented).toBe(false)
    const folder = dropEvent([directoryItem('甲', [imageFile('甲/photo.png')])])
    window.dispatchEvent(folder)
    await waitFor(() => { expect(dropped.createDrafts).toHaveBeenCalledOnce() })
    const broken = dropEvent([brokenDirectoryItem()])
    window.dispatchEvent(broken)
    await waitFor(() => { expect(screen.getByRole('status').textContent).toBe('无法读取拖入的文件夹') })
  })

  it('releases folder drafts when the chip loses focus and leaves another tool to the model', async () => {
    const h = chipHarness({ focus: LOGO_REMOVAL_TOOL_ID })
    const view = render(<LogoRemovalChip {...h.props} />)
    fireEvent.change(folderInput(), { target: { files: [imageFile('甲/photo.png')] } })
    const ids = h.createDrafts.mock.results[0]?.value as DraftAttachmentId[]
    h.setAttachmentIds(ids)
    view.rerender(<LogoRemovalChip {...h.props} />)
    fireEvent.click(screen.getByRole('button', { name: '退出' }))
    expect(h.setFocus).toHaveBeenCalledWith(null)
    h.setFocusValue(null)
    view.rerender(<LogoRemovalChip {...h.props} />)
    expect(h.removeAttachment).toHaveBeenCalledWith(ids[0])
    expect(h.releaseDrafts).toHaveBeenCalledWith(ids)
    h.setFocusValue(null)
    view.rerender(<LogoRemovalChip {...h.props} />)
    await expect(h.interceptor()(send({ composerFocus: { id: LOGO_REMOVAL_TOOL_ID, direct: true } }))).resolves.toEqual({
      kind: 'error', text: '正在处理上一批，请稍候',
    })
    await expect(h.interceptor()(send({ composerFocus: undefined }))).resolves.toBeNull()
  })
})

describe('logo folder cards', () => {
  it('shows each folder path and removes only that folder', () => {
    const onRemove = vi.fn()
    const renderFactorySlot = vi.fn<LogoFolderAttachmentsProps['renderFactorySlot']>(() => <div data-testid="ordinary-rail" />)
    const loose: ComposerAttachment = { kind: 'file', id: 'loose' as DraftAttachmentId, file: new File(['x'], 'notes.txt') }
    const props: LogoFolderAttachmentsProps = {
      ...standard(),
      attachments: [markedAttachment(FIRST, '甲/photo.png'), markedAttachment(SECOND, '甲/plain.png'), loose],
      uploads: {}, onRemoveAttachment: onRemove, onAddFiles: vi.fn(), canAcceptDrop: true, canSubmit: true,
      onRetryFile: vi.fn(), uploadFailureText: reason => reason, renderFactorySlot, matched: true,
      inputActions: {
        captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, insertQuote: () => false,
        setDraft: () => undefined, persistDraft: () => undefined, addAttachments: () => true, removeAttachment: vi.fn(),
        pruneAttachments: () => undefined, submit: () => undefined,
      },
      useInput: select => select({ draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }),
      t,
    }
    const view = render(<LogoFolderAttachments {...props} />)
    expect(screen.getByText('甲')).toBeTruthy()
    expect(screen.getByText('2 张 · 8B')).toBeTruthy()
    expect(screen.getByTestId('ordinary-rail')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '展开' }))
    expect(screen.getByText('甲/photo.png')).toBeTruthy()
    expect(screen.getByText('甲/plain.png')).toBeTruthy()
    expect(view.container.querySelectorAll('img')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(view.container.querySelectorAll('img')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '移除' }))
    expect(onRemove.mock.calls).toEqual([[FIRST], [SECOND]])
  })

  it('disables removal while the composer is busy', () => {
    const props: LogoFolderAttachmentsProps = {
      ...standard(),
      attachments: [markedAttachment(FIRST, '甲/photo.png')],
      uploads: {}, onRemoveAttachment: vi.fn(), onAddFiles: vi.fn(), canAcceptDrop: true, canSubmit: false,
      onRetryFile: vi.fn(), uploadFailureText: reason => reason,
      renderFactorySlot: () => null, matched: true,
      inputActions: {
        captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, insertQuote: () => false,
        setDraft: () => undefined, persistDraft: () => undefined, addAttachments: () => true, removeAttachment: vi.fn(),
        pruneAttachments: () => undefined, submit: () => undefined,
      },
      useInput: select => select({ draft: '', attachmentIds: [], draftRev: 0, phase: 'adjudicating', occurrences: [], queue: [] }),
      t,
    }
    render(<LogoFolderAttachments {...props} />)
    expect(screen.getByRole('button', { name: '移除' }).hasAttribute('disabled')).toBe(true)
  })
})

describe('logo result card', () => {
  function node(data: LogoRemovalPublication): Parameters<typeof LogoResultCard>[0]['node'] {
    return {
      key: 'logo-card', id: data.id, kind: 'logo-removal-result', target: 'chat', anchorSeq: 3,
      location: { kind: 'session' }, visibility: 'visible', data,
    }
  }

  it('lists repaired, unconfirmed, and unchanged images apart and links the fallback page', async () => {
    const readStatus = vi.fn(async () => undefined)
    render(<LogoResultCard node={node(snapshot())} readStatus={readStatus} t={t} />)
    expect(screen.getByRole('heading', { name: '并非全部图片都已去除 logo' })).toBeTruthy()
    expect(screen.queryByText('全部成功')).toBeNull()
    expect(screen.queryByText('全部完成')).toBeNull()
    expect(screen.queryByText(/image2/iu)).toBeNull()
    expect(screen.getByText('含 logo，已自动处理 1 张')).toBeTruthy()
    expect(screen.getByText('需要确认，未自动修复 1 张')).toBeTruthy()
    expect(screen.getByText('无 logo，未修改 1 张')).toBeTruthy()
    expect(screen.getByText('folder-a/photo.png')).toBeTruthy()
    expect(screen.getByText('folder-b/photo.png')).toBeTruthy()
    expect(screen.getByText('排队')).toBeTruthy()
    expect(screen.getByText('待处理')).toBeTruthy()
    expect(screen.getByText('已跳过')).toBeTruthy()
    expect(screen.getByText('阶段 处理中')).toBeTruthy()
    expect(screen.getByText('已完成 0/3，剩余约 1 分钟')).toBeTruthy()
    expect(screen.getByText('按 2 张含框图片估算约 1 分钟（需要确认的图片不进入本路径的修复队列）')).toBeTruthy()
    expect(screen.getByText('并发 1')).toBeTruthy()
    expect(screen.getByText('输出目录 /store/batch-1')).toBeTruthy()
    const zip = screen.getByRole('link', { name: '下载 ZIP' }).getAttribute('href') ?? ''
    expect(zip).toContain(`${LOGO_REMOVAL_PATH}?op=zip`)
    expect(zip).toContain('batch=batch-1')
    expect(zip).toContain('ids=none')
    expect(zip).not.toContain('confirm')
    const page = screen.getByRole('link', { name: '在去 logo 页面调整框选' })
    expect(page.getAttribute('href')).toBe(`${LOGO_REMOVAL_PATH}?batch=batch-1`)
    expect(page.getAttribute('target')).toBe('_blank')
    expect(readStatus).toHaveBeenCalledWith('batch-1', expect.any(AbortSignal))
  })

  it('does not call a pure has-logo batch unfinished, and keeps a failed image visible', async () => {
    const repaired = snapshot({
      phase: 'done', completedCount: 1, totalCount: 1, remainingMinutes: 0, processCount: 1,
      items: [{ id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'done', ignored: false }],
    })
    const readStatus = vi.fn(async () => repaired)
    const view = render(<LogoResultCard node={node(repaired)} readStatus={readStatus} t={t} />)
    expect(await screen.findByRole('heading', { name: '已去除确认含 logo 的图片' })).toBeTruthy()
    expect(screen.getByText('需要确认，未自动修复 0 张')).toBeTruthy()
    expect(screen.getByText('无 logo，未修改 0 张')).toBeTruthy()
    expect(screen.queryByText('已忽略非图片 0 个')).toBeNull()
    const running = snapshot({
      items: [{ id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'processing', ignored: false }],
      totalCount: 1, processCount: 1,
    })
    readStatus.mockResolvedValue(running)
    view.rerender(<LogoResultCard node={node(running)} readStatus={readStatus} t={t} />)
    expect(await screen.findByRole('heading', { name: '正在去除 logo' })).toBeTruthy()
    expect(screen.getByText('处理中')).toBeTruthy()
    const failed = snapshot({
      phase: 'done',
      items: [
        { id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'gpu' },
        { id: 'note', name: '甲/notes.txt', verdict: 'ignored', status: 'skipped', ignored: true },
      ],
    })
    readStatus.mockResolvedValue(undefined)
    view.rerender(<LogoResultCard node={node(failed)} readStatus={readStatus} t={t} />)
    expect(await screen.findByRole('heading', { name: '并非全部图片都已去除 logo' })).toBeTruthy()
    expect(screen.getByText('失败原因 gpu')).toBeTruthy()
    expect(screen.getByText('已忽略非图片 1 个')).toBeTruthy()
    expect(screen.getByText('失败')).toBeTruthy()
  })

  it('polls while the batch is running and keeps the last snapshot when a read fails', async () => {
    vi.useFakeTimers()
    const initial = snapshot()
    const later = snapshot({ completedCount: 1, items: [
      { id: 'has', name: 'folder-a/photo.png', verdict: 'has-logo', status: 'done', ignored: false },
      { id: 'confirm', name: 'folder-b/photo.png', verdict: 'needs-confirm', status: 'pending', ignored: false },
      { id: 'none', name: 'folder-a/plain.png', verdict: 'no-logo', status: 'skipped', ignored: false },
    ] })
    const readStatus = vi.fn<() => Promise<LogoRemovalPublication | undefined>>()
      .mockResolvedValueOnce(later)
      .mockResolvedValueOnce(later)
    const view = render(<LogoResultCard node={node(initial)} readStatus={readStatus} t={t} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('已完成 1/3，剩余约 1 分钟')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(readStatus).toHaveBeenCalledTimes(2)
    readStatus.mockRejectedValueOnce(new Error('closed'))
    view.rerender(<LogoResultCard node={node({ ...later, id: 'batch-2' })} readStatus={readStatus} t={t} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('已完成 1/3，剩余约 1 分钟')).toBeTruthy()
    view.unmount()
  })
})

describe('logo result replay', () => {
  it('builds one card from the auto-submit event without a model message', () => {
    const data = snapshot({ phase: 'done' })
    const view: ConversationViewDefinition<ConversationViewNode, readonly ConversationViewNode[]> = {
      target: 'chat', create: () => {
        let current: readonly ConversationViewNode[] = []
        return {
          empty: current,
          replace: ({ nodes }) => { current = nodes; return current },
          apply: ({ upserts }) => {
            const nodes = new Map(current.map(node => [node.key, node]))
            for (const node of upserts) nodes.set(node.key, node)
            current = [...nodes.values()]
            return current
          },
        }
      },
    }
    const assembler = new ConversationNodeAssembler(
      { entries: () => [logoResultDefinition], fallbackEntry: () => undefined }, { entries: () => [view] },
    )
    assembler.activateTarget('chat')
    const event: SessionEvent<'productPipeline/logo-removal'> = {
      type: 'productPipeline/logo-removal', seq: SessionSeq(4), time: 4, data,
    }
    assembler.replaceWindow([{ type: 'event', event }], false)
    assembler.flush()
    expect(assembler.snapshot('chat')).toMatchObject([{
      kind: 'logo-removal-result', id: data.id, anchorSeq: 4, groupTree: 'turn', data,
    }])
  })
})

describe('logo removal registration', () => {
  it('registers the card immediately and the chip only after HEAD 200', async () => {
    const hidden = await openLogoHost(async () => new Response(null, { status: 401 }))
    expect(hidden.registered).toEqual(['logo-removal-result'])
    expect(hidden.inner.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(hidden.inner.slots.entries('conversation.chat.node').some(entry => entry.options.key === 'logo-removal-result')).toBe(true)
    await hidden.ctx.fiber.dispose()

    const shown = await openLogoHost(async () => new Response(null, { status: 200, headers: { 'x-dsh-logo-max-images': '12' } }))
    const chip = shown.inner.slots.entries('conversation.input.left').find(entry => entry.options.id === LOGO_REMOVAL_TOOL_ID)
    if (chip === undefined) throw new Error('expected the logo chip')
    expect(chip.options.order).toBe(LOGO_REMOVAL_ORDER)
    expect(chip.options.label?.()).toBe('批量去 logo')
    const face = injected(chip)
    expect(face.maxImages).toBe(12)
    face.setFocus(LOGO_REMOVAL_TOOL_ID)
    face.setFocus(null)
    expect(shown.set).toHaveBeenNthCalledWith(1, SESSION, LOGO_REMOVAL_TOOL_ID, { hidesModelSeat: true })
    expect(shown.set).toHaveBeenNthCalledWith(2, SESSION, null, { hidesModelSeat: false })
    const file = imageFile('甲/photo.png')
    const drafts = face.createDrafts([file])
    expect(isLogoRemovalDraft(file)).toBe(true)
    expect(drafts).toEqual(['draft-0'])
    const marked = imageFile('乙/photo.png')
    markLogoRemovalDraft(marked)
    const plain = new File(['x'], 'notes.txt')
    shown.attachments.push(
      { id: FIRST, kind: 'file', file: marked },
      { id: SECOND, kind: 'file', file: plain },
    )
    expect(face.materials([FIRST, SECOND])).toEqual([{ id: FIRST, file: marked, relativePath: '乙/photo.png' }])
    const presentation = shown.inner.slots.entries('conversation.input.attachments.presentation')[0]
    if (presentation?.select === undefined) throw new Error('expected folder presentation')
    const select = presentation.select as (owner: { attachments: readonly ComposerAttachment[] }) => true | null
    expect(select({ attachments: [{ id: FIRST, kind: 'file', file: marked }] })).toBe(true)
    expect(select({ attachments: [{ id: SECOND, kind: 'file', file: plain }] })).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => accepted({ id: 'batch-7' })))
    await expect(face.run([material('folder-a/photo.png', FIRST)], new AbortController().signal)).resolves.toEqual({ kind: 'success' })
    const many = Array.from({ length: 13 }, (_item, index) => material(`夹/p${String(index)}.png`, `id-${String(index)}` as DraftAttachmentId))
    await expect(face.run(many, new AbortController().signal)).resolves.toMatchObject({
      kind: 'error', text: '图片超过 12 张，请拆成多批再发送',
    })
    const text = new File(['x'], 'notes.txt')
    await expect(face.run([{ id: FIRST, file: text, relativePath: '甲/notes.txt' }], new AbortController().signal)).resolves.toEqual({
      kind: 'error', text: '请选择包含 JPG 或 PNG 的文件夹',
    })
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: false, error: { message: 'disk full' } }, 500)))
    await expect(face.run([material('甲/a.png')], new AbortController().signal)).resolves.toEqual({
      kind: 'error', text: '去 logo 没有完成：disk full',
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })))
    await expect(face.run([material('甲/a.png')], new AbortController().signal)).resolves.toEqual({
      kind: 'error', text: '去 logo 没有完成：请求失败（HTTP 503）',
    })
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: false })))
    await expect(face.run([material('甲/a.png')], new AbortController().signal)).resolves.toEqual({
      kind: 'error', text: '去 logo 没有完成：去 logo 没有接受这次请求',
    })
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true, value: {} })))
    await expect(face.run([material('甲/a.png')], new AbortController().signal)).resolves.toEqual({
      kind: 'error', text: '去 logo 没有完成：去 logo 没有打开批次',
    })
    const transport = vi.fn<typeof fetch>()
    transport.mockRejectedValueOnce({ down: true })
    vi.stubGlobal('fetch', transport)
    await expect(face.run([material('甲/a.png')], new AbortController().signal)).resolves.toEqual({
      kind: 'error', text: '去 logo 没有完成：上传没有完成',
    })
    await shown.ctx.fiber.dispose()
    expect(shown.release).toHaveBeenCalledWith(LOGO_REMOVAL_TOOL_ID)
    expect(shown.registered).toEqual([])
  })

  it('leaves the chip unregistered when the probe is cancelled', async () => {
    const ctx = new Context()
    await ctx.plugin(SlotRegistry).await()
    provideLogo(ctx, [], () => [], vi.fn(), vi.fn())
    let chips = 0
    const register = ctx.slots.register.bind(ctx.slots)
    ctx.slots.register = ((options: { name: string; id?: string }, component: never) => {
      if (options.name === 'conversation.input.left' && options.id === LOGO_REMOVAL_TOOL_ID) chips += 1
      return register(options, component)
    }) as typeof ctx.slots.register
    const pending = startLogoRemoval(ctx, t, (_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) })
    }))
    await ctx.fiber.dispose()
    await pending
    expect(chips).toBe(0)
  })
})

function dropEvent(items: DataTransferItem[]): Event {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], items } })
  return event
}

function fileItem(file: File): DataTransferItem {
  return {
    kind: 'file', type: file.type, getAsFile: () => file, getAsString: () => undefined,
    webkitGetAsEntry: () => ({
      name: file.name, fullPath: `/${file.name}`, isFile: true, isDirectory: false,
    }) as FileSystemEntry,
  }
}

function directoryItem(name: string, files: readonly File[]): DataTransferItem {
  let pending = true
  const children: FileSystemEntry[] = files.map(file => ({
    name: file.name, fullPath: `/${name}/${file.name}`, isFile: true, isDirectory: false,
    file: (resolve: (value: File) => void) => { resolve(file) },
  }) as FileSystemFileEntry)
  return {
    kind: 'file', type: '', getAsFile: () => null, getAsString: () => undefined,
    webkitGetAsEntry: () => ({
      name, fullPath: `/${name}`, isFile: false, isDirectory: true,
      createReader: () => ({
        readEntries: (success: (entries: FileSystemEntry[]) => void) => {
          success(pending ? children : [])
          pending = false
        },
      }),
    }) as FileSystemDirectoryEntry,
  }
}

function brokenDirectoryItem(): DataTransferItem {
  return {
    kind: 'file', type: '', getAsFile: () => null, getAsString: () => undefined,
    webkitGetAsEntry: () => ({
      name: '甲', fullPath: '/甲', isFile: false, isDirectory: true,
      createReader: () => ({
        readEntries: (_success: (entries: FileSystemEntry[]) => void, error: (cause: DOMException) => void) => {
          error(new DOMException('denied'))
        },
      }),
    }) as FileSystemDirectoryEntry,
  }
}

interface LogoFace {
  readonly maxImages: number
  readonly setFocus: (id: string | null) => void
  readonly materials: (ids: readonly DraftAttachmentId[]) => readonly LogoMaterial[]
  readonly createDrafts: (files: readonly File[]) => readonly DraftAttachmentId[]
  readonly run: (files: readonly LogoMaterial[], signal: AbortSignal) => Promise<{ kind: 'success' | 'error'; text?: string }>
}

function injected(entry: StoredEntry): LogoFace {
  if (entry.inject === undefined) throw new Error('expected inject')
  const value = Reflect.apply(entry.inject, undefined, [SESSION]) as LogoFace
  if (typeof value.maxImages !== 'number' || typeof value.run !== 'function') throw new Error('expected the logo face')
  return value
}

interface LogoHost {
  readonly ctx: Context
  readonly inner: Context
  readonly set: ReturnType<typeof vi.fn>
  readonly release: ReturnType<typeof vi.fn>
  readonly registered: string[]
  attachments: ComposerAttachment[]
}

function provideLogo(
  child: Context,
  registered: string[],
  attachments: () => ComposerAttachment[],
  set: ReturnType<typeof vi.fn>,
  release: ReturnType<typeof vi.fn>,
): void {
  child.provide('uiConversation', { events: { register: (definition: { kind: string }) => {
    registered.push(definition.kind)
    return () => {
      const index = registered.indexOf(definition.kind)
      if (index >= 0) registered.splice(index, 1)
    }
  } } })
  child.provide('conversation', {
    toolFocus: { set, release, storeFor: () => ({ getSnapshot: () => null, subscribe: () => () => undefined }) },
    registerSubmitInterceptor: () => () => undefined,
    resolveDraftAttachments: () => attachments(),
    createDrafts: (_session: SessionId, files: readonly File[]) => files.map((_file, index) => ({ id: `draft-${String(index)}` })),
    releaseDraftAttachment: () => undefined,
  })
  child.slots.register({
    name: 'root',
    children: {
      'conversation.input.left': { kind: 'list', scope: 'session' },
      'conversation.chat.node': { kind: 'keyed', scope: 'session' },
      'conversation.input.attachments.presentation': { kind: 'chain', scope: 'session' },
    },
  } as never, (() => null) as never)
}

async function openLogoHost(fetchImpl: typeof fetch): Promise<LogoHost> {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const registered: string[] = []
  const attachments: ComposerAttachment[] = []
  const set = vi.fn()
  const release = vi.fn()
  provideLogo(ctx, registered, () => attachments, set, release)
  await startLogoRemoval(ctx, t, fetchImpl)
  return { ctx, inner: ctx, set, release, registered, attachments }
}
