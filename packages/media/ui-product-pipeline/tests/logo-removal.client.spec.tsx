// @vitest-environment jsdom
/** Composer logo removal: gating, folder send, and the conversation result card. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import type { ISessions, SessionReference, SessionRetainOptions, SessionTarget } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { ComposerAttachment, ComposerDraftOptions, ComposerSubmitInterceptor, ComposerSubmitRequest, DraftAttachmentId, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  ConversationNodeAssembler, type ConversationViewDefinition, type ConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { LogoRemovalPublication } from '@deepseek-ai/dsh-product-pipeline/types'
import { LogoFolderAttachments, type LogoFolderAttachmentsProps } from '../src/client/LogoFolderAttachments.tsx'
import { LogoRemovalChip, type LogoRemovalChipProps } from '../src/client/LogoRemovalChip.tsx'
import { LogoResultCard } from '../src/client/LogoResultCard.tsx'
import { LOGO_REMOVAL_ORDER, LOGO_REMOVAL_TOOL_ID } from '../src/client/constants.ts'
import { isLogoImage, logoFolders, logoRelativePath, type LogoMaterial } from '../src/client/logo-files.ts'
import { LOGO_MAX_IMAGES, isLogoRemovalDraft, markLogoRemovalDraft, probeLogoRemoval } from '../src/client/logo-api.ts'
import { logoResultDefinition } from '../src/client/logo-result-definition.ts'
import { fetchLogoRemovalStatus, readLogoRemovalStatus } from '../src/client/logo-status.ts'
import { runLogoRemoval, type LogoSubmitProgress } from '../src/client/logo-submit.ts'
import { logoSessionTitle, startLogoRemoval } from '../src/client/logo-entry.ts'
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
const LOGO_SESSION = SessionId('new-logo-session')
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
  readonly setRun: (next: LogoRemovalChipProps['run']) => void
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
  const input: Omit<InputState, 'attachmentIds'> & { attachmentIds: DraftAttachmentId[] } = {
    draft: '', attachmentIds: [...(options.attachmentIds ?? [])], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
  }
  const originals = new Map<DraftAttachmentId, File>()
  let interceptor: ComposerSubmitInterceptor | undefined
  const setFocus = vi.fn((id: string | null) => { focus = id })
  const removeAttachment = vi.fn()
  const releaseDrafts = vi.fn()
  let behavior: LogoRemovalChipProps['run'] = async () => ({ kind: 'success' })
  const run = vi.fn<LogoRemovalChipProps['run']>((files, signal, onProgress) => behavior(files, signal, onProgress))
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
    pickAttachments: () => undefined,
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
    const post = vi.fn<typeof fetch>(async () => accepted())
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
    const onProgress = vi.fn<(progress: LogoSubmitProgress) => void>()
    const done = await runLogoRemoval({
      files: [material('folder-a/photo.png', FIRST), material('folder-b/photo.png', SECOND)],
      sessionId: SESSION, maxImages: 2, signal, post, onProgress,
    })
    expect(done).toEqual({ ok: true })
    expect(onProgress.mock.calls).toEqual([
      [{ stage: 'uploading', completed: 0, total: 2 }],
      [{ stage: 'uploading', completed: 1, total: 2 }],
      [{ stage: 'uploading', completed: 2, total: 2 }],
      [{ stage: 'preparing', completed: 2, total: 2 }],
    ])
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
    const pending = Promise.withResolvers<Awaited<ReturnType<LogoRemovalChipProps['run']>>>()
    h.setRun(() => pending.promise)
    const view = render(<LogoRemovalChip {...h.props} />)
    fireEvent.change(folderInput(), { target: { files: [imageFile('甲/photo.png')] } })
    const ids = h.createDrafts.mock.results[0]?.value as DraftAttachmentId[]
    h.setAttachmentIds(ids)
    view.rerender(<LogoRemovalChip {...h.props} />)
    const first = h.interceptor()(send({ attachmentIds: ids }))
    try {
      await expect(h.interceptor()(send({ attachmentIds: ids }))).resolves.toEqual({ kind: 'error', text: '正在处理上一批，请稍候' })
    } finally {
      await act(async () => {
        pending.resolve({ kind: 'success' })
        await first
      })
    }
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
  })

  it('shows upload and detection progress until the host accepts', async () => {
    const h = chipHarness({ focus: LOGO_REMOVAL_TOOL_ID, attachmentIds: [FIRST, SECOND] })
    h.remember(FIRST, imageFile('甲/a.png'))
    h.remember(SECOND, imageFile('乙/b.png'))
    const pending = Promise.withResolvers<Awaited<ReturnType<LogoRemovalChipProps['run']>>>()
    let report: (progress: LogoSubmitProgress) => void = unused
    h.setRun((_files, _signal, onProgress) => {
      if (onProgress === undefined) throw new Error('expected progress callback')
      report = onProgress
      onProgress({ stage: 'uploading', completed: 0, total: 2 })
      return pending.promise
    })
    render(<LogoRemovalChip {...h.props} />)
    let submission: ReturnType<ComposerSubmitInterceptor> | undefined
    act(() => { submission = h.interceptor()(send({ attachmentIds: [FIRST, SECOND] })) })
    try {
      expect(screen.getByRole('status').textContent).toBe('正在上传 0/2 张')
      expect(screen.getByRole('progressbar').getAttribute('value')).toBe('0')
      expect(screen.getByRole('progressbar').getAttribute('max')).toBe('2')
      act(() => { report({ stage: 'uploading', completed: 1, total: 2 }) })
      expect(screen.getByRole('status').textContent).toBe('正在上传 1/2 张')
      expect(screen.getByRole('progressbar').getAttribute('value')).toBe('1')
      act(() => { report({ stage: 'preparing', completed: 2, total: 2 }) })
      expect(screen.getByRole('status').textContent).toBe('正在识别 logo')
      expect(screen.getByRole('progressbar').hasAttribute('value')).toBe(false)
      expect(h.releaseDrafts).not.toHaveBeenCalled()
    } finally {
      await act(async () => {
        pending.resolve({ kind: 'success' })
        await submission
      })
    }
    await expect(submission).resolves.toEqual({ kind: 'success' })
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(h.releaseDrafts).toHaveBeenCalledWith([FIRST, SECOND])
  })

  it.each(['rejected', 'accepted'] as const)('handles an aborted signal after the host %s the batch', async (outcome) => {
    const h = chipHarness({ focus: LOGO_REMOVAL_TOOL_ID, attachmentIds: [FIRST] })
    const file = imageFile('甲/a.png')
    h.remember(FIRST, file)
    const controller = new AbortController()
    h.setRun((_files, signal, onProgress) => {
      expect(signal).toBe(controller.signal)
      onProgress?.({ stage: 'preparing', completed: 1, total: 1 })
      controller.abort()
      return Promise.resolve(outcome === 'accepted' ? { kind: 'success' } : { kind: 'error', text: '请求已取消，后端未接受' })
    })
    render(<LogoRemovalChip {...h.props} />)
    await act(async () => {
      const result = await h.interceptor()(send({ attachmentIds: [FIRST], signal: controller.signal }))
      expect(result).toEqual(outcome === 'accepted' ? { kind: 'success' } : { kind: 'error', text: '请求已取消，后端未接受' })
    })
    expect(controller.signal.aborted).toBe(true)
    expect(h.run).toHaveBeenCalledWith([{ id: FIRST, file, relativePath: '甲/a.png' }], controller.signal, expect.any(Function))
    expect(screen.queryByRole('progressbar')).toBeNull()
    if (outcome === 'accepted') {
      expect(h.removeAttachment).toHaveBeenCalledWith(FIRST)
      expect(h.releaseDrafts).toHaveBeenCalledWith([FIRST])
      expect(h.setFocus).toHaveBeenCalledWith(null)
      expect(screen.queryByRole('status')).toBeNull()
    } else {
      expect(h.removeAttachment).not.toHaveBeenCalled()
      expect(h.releaseDrafts).not.toHaveBeenCalled()
      expect(h.setFocus).not.toHaveBeenCalled()
      expect(screen.getByRole('status').textContent).toBe('请求已取消，后端未接受')
    }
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
    const { composerFocus: _focus, ...unfocused } = send()
    await expect(h.interceptor()(unfocused)).resolves.toBeNull()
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

  function expectNoServerPath(): void {
    expect(screen.queryByText(/已保存到|复制路径|\/store\/batch-1|ComfyUI|gpu|处理前|处理后|框选/u)).toBeNull()
  }

  it('shows only simple progress while running, plus the progress page link', async () => {
    const running = snapshot({ completedCount: 1 })
    const readStatus = vi.fn(async () => running)
    const view = render(<LogoResultCard node={node(running)} readStatus={readStatus} sessionId="logo-session" t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    expect(screen.getByRole('heading').textContent).toBe('正在去除 logo')
    expect(screen.getByText('已处理 1/3 张')).toBeTruthy()
    const progress = screen.getByRole('progressbar', { name: '批量去 logo' })
    expect(progress.getAttribute('aria-valuenow')).toBe('1')
    expect(progress.getAttribute('aria-valuemax')).toBe('3')
    const page = screen.getByRole('link', { name: '查看进度' })
    expect(page.getAttribute('href')).toContain('batch=batch-1')
    expect(page.getAttribute('href')).toContain('session=logo-session')
    expect(screen.queryByRole('link', { name: '下载' })).toBeNull()
    expect(view.container.textContent).toBe('正在去除 logo已处理 1/3 张查看进度')
    expectNoServerPath()
    expect(readStatus).toHaveBeenCalledWith('batch-1', expect.any(AbortSignal))
  })

  it.each(['repaired', 'no-logo', 'mixed'] as const)('treats a completed %s batch as success', async (kind) => {
    const items: LogoRemovalPublication['items'] = [
      ...kind === 'no-logo' ? [] : [{ id: 'has', name: '甲/photo.png', verdict: 'has-logo' as const, status: 'done' as const, ignored: false }],
      ...kind === 'repaired' ? [] : [{ id: 'none', name: '甲/plain.png', verdict: 'no-logo' as const, status: 'skipped' as const, ignored: false }],
    ]
    const done = snapshot({ phase: 'done', completedCount: items.length, totalCount: items.length, remainingMinutes: 0, items })
    const readStatus = vi.fn(async () => done)
    const sendToImage2 = vi.fn(async () => true)
    render(<LogoResultCard node={node(done)} readStatus={readStatus} sendToImage2={sendToImage2} t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    expect(screen.getByRole('heading').textContent).toBe('去 logo 完成')
    const line = kind === 'repaired'
      ? '成功 1 张 · 未完成 0 张'
      : kind === 'no-logo'
        ? '成功 0 张 · 未完成 0 张 · 无 logo 1 张'
        : '成功 1 张 · 未完成 0 张 · 无 logo 1 张'
    expect(screen.getByText(line)).toBeTruthy()
    expect(screen.getAllByRole('link', { name: '下载' })).toHaveLength(items.length)
    expect(screen.getByRole('link', { name: '下载全部成品' }).getAttribute('href')).toContain('op=archive')
    expect(screen.queryByRole('heading', { name: '未完成的图片' })).toBeNull()
    expectNoServerPath()
    fireEvent.click(screen.getAllByRole('button', { name: '送去图片生成' })[0]!)
    await act(async () => { await sendToImage2.mock.results[0]?.value })
    expect(sendToImage2).toHaveBeenCalledWith(kind === 'no-logo' ? 'plain.png' : 'photo.png', expect.stringContaining('kind=result'))
  })

  it.each([false, true])('names unfinished images in Chinese and offers a download of the original: saved %s', async (saved) => {
    const done = snapshot({
      phase: 'done', completedCount: saved ? 1 : 0, totalCount: saved ? 3 : 2,
      items: [
        { id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'gpu' },
        { id: 'confirm', name: '甲/uncertain.png', verdict: 'needs-confirm', status: 'pending', ignored: false, error: 'Logo location is uncertain; image was not changed' },
        { id: 'note', name: '甲/notes.txt', verdict: 'ignored', status: 'skipped', ignored: true },
        ...saved ? [{ id: 'done', name: '甲/done.png', verdict: 'has-logo' as const, status: 'done' as const, ignored: false }] : [],
      ],
    })
    const readStatus = vi.fn(async () => done)
    render(<LogoResultCard node={node(done)} readStatus={readStatus} t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    expect(screen.getByRole('heading', { name: '处理结束，有图片未完成' })).toBeTruthy()
    expect(screen.getByText(saved ? '成功 1 张 · 未完成 2 张' : '成功 0 张 · 未完成 2 张')).toBeTruthy()
    expect(screen.getByText('photo.png：这张没处理成功，原图已保留，请单张重试')).toBeTruthy()
    expect(screen.getByText('uncertain.png：没认准 logo 位置，这张没改，原图已保留')).toBeTruthy()
    expect(screen.getByText('没认准 logo 位置，可以下载原图自己处理')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: '下载原图' })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: '重新处理' })).toHaveLength(1)
    expect(screen.queryByText('notes.txt')).toBeNull()
    expect(screen.queryByRole('link', { name: '下载全部成品' }) !== null).toBe(saved)
    expectNoServerPath()
  })

  it('retries one failed image and does not offer retry when the location is uncertain', async () => {
    const failed = snapshot({
      phase: 'done', completedCount: 1, totalCount: 1, remainingMinutes: 0,
      items: [{ id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'product-pipeline: logo red remains inside the box' }],
    })
    const readStatus = vi.fn(async () => failed)
    const retryItem = vi.fn(async () => ({ ok: true as const }))
    render(<LogoResultCard node={node(failed)} readStatus={readStatus} retryItem={retryItem} t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    expect(screen.getByText('photo.png：logo 没去干净，已保留原图')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重新处理' }))
    await act(async () => { await retryItem.mock.results[0]?.value })
    expect(retryItem).toHaveBeenCalledWith('batch-1', 'has', expect.any(AbortSignal))
  })

  it('resumes polling after a retry moves the batch back to running', async () => {
    vi.useFakeTimers()
    const failed = snapshot({
      phase: 'done', completedCount: 1, totalCount: 1, remainingMinutes: 0,
      items: [{ id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'gpu' }],
    })
    const running = snapshot({
      completedCount: 0, totalCount: 1,
      items: [{ id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'queued', ignored: false }],
    })
    const repaired = snapshot({
      phase: 'done', completedCount: 1, totalCount: 1, remainingMinutes: 0,
      items: [{ id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'done', ignored: false }],
    })
    const readStatus = vi.fn<Parameters<typeof LogoResultCard>[0]['readStatus']>()
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(repaired)
    const retryItem = vi.fn(async () => ({ ok: true as const }))
    const view = render(<LogoResultCard node={node(failed)} readStatus={readStatus} retryItem={retryItem} t={t} />)
    try {
      await act(async () => { await readStatus.mock.results[0]?.value })
      expect(screen.getByRole('heading', { name: '处理结束，有图片未完成' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '重新处理' }))
      await act(async () => { await retryItem.mock.results[0]?.value })
      expect(screen.getByRole('heading').textContent).toBe('正在去除 logo')
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(screen.getByRole('heading').textContent).toBe('去 logo 完成')
      expect(screen.getByText('成功 1 张 · 未完成 0 张')).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(readStatus).toHaveBeenCalledTimes(4)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it('explains a refused retry and a refused image handoff', async () => {
    const failed = snapshot({
      phase: 'done', completedCount: 2, totalCount: 2, remainingMinutes: 0,
      items: [
        { id: 'done', name: '甲/done.png', verdict: 'has-logo', status: 'done', ignored: false },
        { id: 'confirm', name: '甲/confirm.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'gpu' },
        { id: 'missing', name: '甲/missing.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'gpu' },
        { id: 'stopping', name: '甲/stopping.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'gpu' },
        { id: 'host', name: '甲/host.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'gpu' },
      ],
    })
    const readStatus = vi.fn(async () => failed)
    const retryItem = vi.fn(async (_batch: string, itemId: string) => {
      if (itemId === 'confirm') return { ok: false as const, code: 'needs-confirm' }
      if (itemId === 'missing') return { ok: false as const, code: 'not-found' }
      if (itemId === 'stopping') return { ok: false as const, code: 'stopping' }
      return { ok: false as const }
    })
    const sendToImage2 = vi.fn(async () => false)
    render(<LogoResultCard node={node(failed)} readStatus={readStatus} retryItem={retryItem} sendToImage2={sendToImage2} t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    for (const name of ['重新处理']) {
      for (const button of screen.getAllByRole('button', { name })) fireEvent.click(button)
    }
    fireEvent.click(screen.getByRole('button', { name: '送去图片生成' }))
    await act(async () => {
      await Promise.all(retryItem.mock.results.map(result => result.value as Promise<{ ok: false; code?: string }>))
      await sendToImage2.mock.results[0]?.value
    })
    expect(screen.getByText('没认准 logo 位置，这张不能重试')).toBeTruthy()
    expect(screen.getByText('找不到这批图片，请重新发送')).toBeTruthy()
    expect(screen.getByText('服务正在重启，请稍后再试')).toBeTruthy()
    expect(screen.getByText('去 logo 服务出错了，请联系管理员')).toBeTruthy()
    expect(screen.getByText('这张图没有放进图片生成，请稍后再试')).toBeTruthy()
  })

  it.each(['rejected', 'undefined'] as const)('continues polling after one %s read and clears the reconnect notice on recovery', async (failure) => {
    vi.useFakeTimers()
    const initial = snapshot()
    const later = snapshot({ completedCount: 1 })
    const done = snapshot({ phase: 'done', completedCount: 3 })
    const readStatus = vi.fn<Parameters<typeof LogoResultCard>[0]['readStatus']>()
      .mockResolvedValueOnce(later)
    if (failure === 'rejected') readStatus.mockRejectedValueOnce(new Error('offline'))
    else readStatus.mockResolvedValueOnce(undefined)
    readStatus.mockResolvedValueOnce(done)
    const view = render(<LogoResultCard node={node(initial)} readStatus={readStatus} t={t} />)
    try {
      await act(async () => { await readStatus.mock.results[0]?.value })
      expect(screen.getByText('已处理 1/3 张')).toBeTruthy()
      expect(screen.queryByRole('status')).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(readStatus).toHaveBeenCalledTimes(2)
      expect(screen.getByText('已处理 1/3 张')).toBeTruthy()
      expect(screen.getByRole('status').textContent).toBe('进度暂时无法更新，正在重新连接')
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(readStatus).toHaveBeenCalledTimes(3)
      expect(screen.getByText('成功 0 张 · 未完成 2 张 · 无 logo 1 张')).toBeTruthy()
      expect(screen.queryByRole('status')).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(readStatus).toHaveBeenCalledTimes(3)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it('cancels a scheduled poll on unmount', async () => {
    vi.useFakeTimers()
    const initial = snapshot()
    const readStatus = vi.fn<Parameters<typeof LogoResultCard>[0]['readStatus']>(async () => initial)
    const view = render(<LogoResultCard node={node(initial)} readStatus={readStatus} t={t} />)
    try {
      await act(async () => { await readStatus.mock.results[0]?.value })
      const signal = readStatus.mock.calls[0]?.[1]
      expect(signal?.aborted).toBe(false)
      expect(vi.getTimerCount()).toBe(1)
      view.unmount()
      expect(signal?.aborted).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(readStatus).toHaveBeenCalledOnce()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it.each(['resolve', 'reject'] as const)('ignores an in-flight read that %ss after unmount', async (settlement) => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<LogoRemovalPublication | undefined>()
    const readStatus = vi.fn<Parameters<typeof LogoResultCard>[0]['readStatus']>(() => pending.promise)
    const view = render(<LogoResultCard node={node(snapshot())} readStatus={readStatus} t={t} />)
    try {
      const signal = readStatus.mock.calls[0]?.[1]
      expect(signal?.aborted).toBe(false)
      view.unmount()
      expect(signal?.aborted).toBe(true)
      await act(async () => {
        if (settlement === 'resolve') pending.resolve(snapshot({ completedCount: 2 }))
        else pending.reject(new Error('closed'))
        await pending.promise.catch(() => undefined)
      })
      expect(vi.getTimerCount()).toBe(0)
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(readStatus).toHaveBeenCalledOnce()
      expect(view.container.textContent).toBe('')
    } finally {
      view.unmount()
      pending.resolve(undefined)
      await act(async () => { await pending.promise.catch(() => undefined) })
      vi.useRealTimers()
    }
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
    const label = chip.options.label
    if (typeof label !== 'function') throw new Error('expected a label function')
    expect(label()).toBe('批量去 logo')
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
      kind: 'error', text: '去 logo 服务出错了，请联系管理员',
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

  it('retains a new dated session through rename and submission, navigating only after acceptance', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 0, 5, 12).getTime())
    const host = await openLogoHost(async () => new Response(null, { status: 200 }))
    const face = registeredLogoFace(host)
    const services = host.sessionServices
    const renameStarted = Promise.withResolvers<undefined>()
    const renamed = Promise.withResolvers<Awaited<ReturnType<typeof services.rename>>>()
    const uploadStarted = Promise.withResolvers<undefined>()
    const uploaded = Promise.withResolvers<Response>()
    const submitStarted = Promise.withResolvers<undefined>()
    const submitted = Promise.withResolvers<Response>()
    services.rename.mockImplementation(() => {
      renameStarted.resolve(undefined)
      return renamed.promise
    })
    const retainedDuringRequests: number[] = []
    const post = vi.fn<typeof fetch>((input) => {
      retainedDuringRequests.push(services.referenceCount)
      const op = new URL(calledUrl(input), 'http://local').searchParams.get('op')
      if (op === 'upload') {
        uploadStarted.resolve(undefined)
        return uploaded.promise
      }
      if (op === 'auto-submit') {
        submitStarted.resolve(undefined)
        return submitted.promise
      }
      return Promise.resolve(accepted())
    })
    vi.stubGlobal('fetch', post)
    const controller = new AbortController()
    const retainedOnOpen: number[] = []
    services.openSession.mockImplementation(() => {
      retainedOnOpen.push(services.referenceCount)
      controller.abort()
    })
    const onProgress = vi.fn<(progress: LogoSubmitProgress) => void>()
    const run = face.run([material('甲/a.png')], controller.signal, onProgress)
    try {
      await renameStarted.promise
      expect(services.create).toHaveBeenCalledExactlyOnceWith({})
      expect(services.engage).toHaveBeenCalledOnce()
      expect(services.retain).toHaveBeenCalledExactlyOnceWith(LOGO_SESSION, { source: 'controllerOperation' })
      expect(services.rename).toHaveBeenCalledExactlyOnceWith('去 logo · 甲 · 1 张')
      expect(services.referenceCount).toBe(1)
      expect(post).not.toHaveBeenCalled()
      expect(services.openSession).not.toHaveBeenCalled()
      renamed.resolve({ ok: true, value: { title: '去 logo · 甲 · 1 张', seq: SessionSeq(1) } })
      await uploadStarted.promise
      expect(services.referenceCount).toBe(1)
      expect(services.releaseReference).not.toHaveBeenCalled()
      expect(services.openSession).not.toHaveBeenCalled()
      expect(onProgress.mock.calls).toEqual([[{ stage: 'uploading', completed: 0, total: 1 }]])
      uploaded.resolve(accepted())
      await submitStarted.promise
      expect(services.referenceCount).toBe(1)
      expect(services.openSession).not.toHaveBeenCalled()
      expect(controller.signal.aborted).toBe(false)
      const url = new URL(calledUrl(post.mock.calls.at(-1)?.[0]), 'http://local')
      expect(url.searchParams.get('session')).toBe(LOGO_SESSION)
      expect(url.searchParams.get('session')).not.toBe(SESSION)
      expect(onProgress.mock.calls).toEqual([
        [{ stage: 'uploading', completed: 0, total: 1 }],
        [{ stage: 'uploading', completed: 1, total: 1 }],
        [{ stage: 'preparing', completed: 1, total: 1 }],
      ])
      submitted.resolve(accepted())
      await expect(run).resolves.toEqual({ kind: 'success' })
      expect(services.openSession).toHaveBeenCalledExactlyOnceWith(LOGO_SESSION)
      expect(controller.signal.aborted).toBe(true)
      expect(retainedDuringRequests).toEqual([1, 1, 1, 1])
      expect(retainedOnOpen).toEqual([1])
      expect(services.referenceCount).toBe(0)
      expect(services.releaseReference).toHaveBeenCalledExactlyOnceWith(LOGO_SESSION)
    } finally {
      renamed.resolve({ ok: true, value: { title: '去 logo · 甲 · 1 张', seq: SessionSeq(1) } })
      uploaded.resolve(accepted())
      submitted.resolve(accepted())
      await run
    }
  })

  it('names one folder, several folders, and loose files differently', () => {
    const now = new Date(2026, 0, 5, 12).getTime()
    expect(logoSessionTitle(t, ['甲/a.png'], now)).toBe('去 logo · 甲 · 1 张')
    expect(logoSessionTitle(t, ['乙/b.png', '甲/a.png', '乙/c.png'], now)).toBe('去 logo · 乙 等 2 个文件夹 · 3 张')
    expect(logoSessionTitle(t, ['a.png', 'b.png'], now)).toBe('去 logo · 0105 12:00 · 2 张')
    expect(logoSessionTitle(t, ['甲/a.png', 'loose.png'], now)).toBe('去 logo · 甲 · 2 张')
  })

  it('creates the session in the workspace that contains the composer session', async () => {
    const host = await openLogoHost(async () => new Response(null, { status: 200 }))
    host.ctx.provide('workspaces', {
      list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws-1', sessionIds: [SESSION] }] }) },
    } as never)
    vi.stubGlobal('fetch', vi.fn(async () => accepted()))
    await expect(registeredLogoFace(host).run([material('甲/a.png')], new AbortController().signal)).resolves.toEqual({ kind: 'success' })
    expect(host.sessionServices.create).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'ws-1' as WorkspaceId })
  })

  it.each([
    ['too-many-images', '图片超过 4 张，请拆成多批再发送'],
    ['too-large', '文件太大，请拆小后再发送'],
    ['duplicate-file', '这批里有同名图片，请改名后再发送'],
    ['already-submitted', '这批已经提交过了'],
    ['needs-confirm', '没认准 logo 位置，这张不能重试'],
    ['not-found', '找不到这批图片，请重新发送'],
    ['not-ready', '这批还没准备好，请稍后再看'],
    ['stopping', '服务正在重启，请稍后再试'],
    ['invalid-request', '请求有误，请重新选择文件夹再发送'],
    ['storage-failed', '去 logo 服务出错了，请联系管理员'],
  ] as const)('maps host code %s to operator copy', async (code, text) => {
    const host = await openLogoHost(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', vi.fn(async (input: string | Request | URL) => {
      const op = new URL(calledUrl(input), 'http://local').searchParams.get('op')
      if (op !== 'upload') return accepted()
      return jsonResponse({
        ok: false,
        error: { code, message: 'disk full', ...(code === 'too-many-images' ? { limit: 4 } : {}) },
      }, 409)
    }))
    await expect(registeredLogoFace(host).run([material('甲/a.png')], new AbortController().signal)).resolves.toEqual({
      kind: 'error', text,
    })
  })

  it('mirrors the main language and stages a finished image from the result card', async () => {
    let active = 'en'
    const listeners: Array<() => void> = []
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('private') })
    const host = await openLogoHost(async () => new Response(null, { status: 200 }), (ctx) => {
      ctx.provide('locale', {
        getSnapshot: () => ({ active }),
        subscribe: (listener: () => void) => {
          listeners.push(listener)
          return () => undefined
        },
      } as never)
    })
    blocked.mockRestore()
    expect(localStorage.getItem('dsh.locale.preference')).toBeNull()
    listeners[0]?.()
    expect(localStorage.getItem('dsh.locale.preference')).toBe('en')
    active = ''
    listeners[0]?.()
    expect(localStorage.getItem('dsh.locale.preference')).toBe('en')
    active = 'zh'
    listeners[0]?.()
    expect(localStorage.getItem('dsh.locale.preference')).toBe('zh')
    const conversation = host.ctx.get('conversation') as {
      createDrafts: (sessionId: SessionId, files: readonly File[], options?: ComposerDraftOptions) =>
      readonly { kind: string; id: string }[]
      input?: { for: (actx: Context) => { addAttachments: (ids: readonly DraftAttachmentId[]) => boolean } }
    }
    conversation.createDrafts = () => [{ kind: 'image', id: 'staged' }]
    conversation.input = { for: () => ({ addAttachments: () => true }) }
    ;(host.ctx.get('sessions') as { scope: (id: SessionId) => object }).scope = () => ({})
    const entry = host.inner.slots.entries('conversation.chat.node').find(item => item.options.key === 'logo-removal-result')
    if (entry?.inject === undefined) throw new Error('expected the result card')
    const actions = Reflect.apply(entry.inject, undefined, [SESSION]) as {
      language: () => string
      retryItem: (batchId: string, itemId: string, signal: AbortSignal) => Promise<{ ok: boolean; code?: string }>
      sendToImage2: (fileName: string, url: string) => Promise<boolean>
    }
    active = 'en'
    expect(actions.language()).toBe('en')
    active = ''
    expect(actions.language()).toBe('zh')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => { throw new Error('not json') } })))
    await expect(actions.retryItem('batch', 'item', new AbortController().signal)).resolves.toEqual({ ok: false })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ error: { code: 'needs-confirm' } }) })))
    await expect(actions.retryItem('batch', 'item', new AbortController().signal)).resolves.toEqual({ ok: false, code: 'needs-confirm' })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) })))
    await expect(actions.retryItem('batch', 'item', new AbortController().signal)).resolves.toEqual({ ok: true })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    await expect(actions.sendToImage2('done.png', '/file')).resolves.toBe(false)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    await expect(actions.sendToImage2('done.png', '/file')).resolves.toBe(false)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob([new Uint8Array([1])], { type: '' }) })))
    await expect(actions.sendToImage2('done.png', '/file')).resolves.toBe(true)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob([new Uint8Array([1])], { type: 'image/jpeg' }) })))
    await expect(actions.sendToImage2('done.png', '/file')).resolves.toBe(true)
    const plain = await openLogoHost(async () => new Response(null, { status: 200 }))
    const plainEntry = plain.inner.slots.entries('conversation.chat.node').find(item => item.options.key === 'logo-removal-result')
    if (plainEntry?.inject === undefined) throw new Error('expected the result card')
    const plainActions = Reflect.apply(plainEntry.inject, undefined, [SESSION]) as { language: () => string }
    expect(plainActions.language()).toBe('zh')
    localStorage.removeItem('dsh.locale.preference')
  })

  it.each(['empty', 'too-many', 'pre-cancelled'] as const)('does not create a session for %s input', async (reason) => {
    const host = await openLogoHost(async () => new Response(null, { status: 200, headers: { 'x-dsh-logo-max-images': '2' } }))
    const face = registeredLogoFace(host)
    const services = host.sessionServices
    const post = vi.fn<typeof fetch>(async () => accepted())
    vi.stubGlobal('fetch', post)
    const controller = new AbortController()
    if (reason === 'pre-cancelled') controller.abort(new Error('cancelled before send'))
    const files = reason === 'empty' ? [] : reason === 'too-many'
      ? [material('甲/a.png'), material('甲/b.png'), material('甲/c.png')] : [material('甲/a.png')]
    const onProgress = vi.fn<(progress: LogoSubmitProgress) => void>()
    await expect(face.run(files, controller.signal, onProgress)).resolves.toEqual({
      kind: 'error',
      text: reason === 'empty' ? '请选择包含 JPG 或 PNG 的文件夹' : reason === 'too-many'
        ? '图片超过 2 张，请拆成多批再发送' : '去 logo 没有完成：cancelled before send',
    })
    expect(services.create).not.toHaveBeenCalled()
    expect(services.retain).not.toHaveBeenCalled()
    expect(services.rename).not.toHaveBeenCalled()
    expect(services.openSession).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
    expect(onProgress).not.toHaveBeenCalled()
  })

  it('does not upload when renaming the new session rejects and releases its reference', async () => {
    const host = await openLogoHost(async () => new Response(null, { status: 200 }))
    const services = host.sessionServices
    services.rename.mockRejectedValueOnce(new Error('rename unavailable'))
    const post = vi.fn<typeof fetch>(async () => accepted())
    vi.stubGlobal('fetch', post)
    const onProgress = vi.fn<(progress: LogoSubmitProgress) => void>()
    await expect(registeredLogoFace(host).run([material('甲/a.png')], new AbortController().signal, onProgress)).resolves.toEqual({
      kind: 'error', text: '去 logo 没有完成：rename unavailable',
    })
    expect(services.create).toHaveBeenCalledExactlyOnceWith({})
    expect(services.retain).toHaveBeenCalledExactlyOnceWith(LOGO_SESSION, { source: 'controllerOperation' })
    expect(post).not.toHaveBeenCalled()
    expect(onProgress).not.toHaveBeenCalled()
    expect(services.openSession).not.toHaveBeenCalled()
    expect(services.referenceCount).toBe(0)
    expect(services.releaseReference).toHaveBeenCalledExactlyOnceWith(LOGO_SESSION)
  })

  it('does not upload when the rename request returns a remote error', async () => {
    const host = await openLogoHost(async () => new Response(null, { status: 200 }))
    host.sessionServices.rename.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'rename refused', {}) })
    const post = vi.fn<typeof fetch>(async () => accepted())
    vi.stubGlobal('fetch', post)
    await expect(registeredLogoFace(host).run([material('甲/a.png')], new AbortController().signal)).resolves.toEqual({
      kind: 'error', text: '去 logo 没有完成：rename refused',
    })
    expect(post).not.toHaveBeenCalled()
    expect(host.sessionServices.openSession).not.toHaveBeenCalled()
  })

  it.each(['upload', 'auto-submit'] as const)('stays in the original conversation when the host refuses %s', async (refused) => {
    const host = await openLogoHost(async () => new Response(null, { status: 200 }))
    const services = host.sessionServices
    const post = vi.fn<typeof fetch>(async (input) => {
      const op = new URL(calledUrl(input), 'http://local').searchParams.get('op')
      return op === refused ? jsonResponse({ ok: false, error: { code: 'invalid-request', message: 'not accepted' } }, 409) : accepted()
    })
    vi.stubGlobal('fetch', post)
    const onProgress = vi.fn<(progress: LogoSubmitProgress) => void>()
    await expect(registeredLogoFace(host).run([material('甲/a.png')], new AbortController().signal, onProgress)).resolves.toEqual({
      kind: 'error', text: '请求有误，请重新选择文件夹再发送',
    })
    const ops = post.mock.calls.map(([input]) => new URL(calledUrl(input), 'http://local').searchParams.get('op'))
    expect(ops).toEqual(refused === 'upload' ? ['create', 'upload'] : ['create', 'upload', 'prepare', 'auto-submit'])
    if (refused === 'upload') expect(onProgress.mock.calls).toEqual([[{ stage: 'uploading', completed: 0, total: 1 }]])
    expect(services.openSession).not.toHaveBeenCalled()
    expect(services.referenceCount).toBe(0)
    expect(services.releaseReference).toHaveBeenCalledExactlyOnceWith(LOGO_SESSION)
  })

  it('leaves the chip unregistered when the probe is cancelled', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.plugin(SlotRegistry).await()
    provideLogo(ctx, [], () => [], vi.fn(), vi.fn())
    const pending = startLogoRemoval(ctx, t, (_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) })
    }))
    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
    await ctx.fiber.dispose()
    await pending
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
  readonly run: LogoRemovalChipProps['run']
}

function registeredLogoFace(host: LogoHost): LogoFace {
  const entry = host.inner.slots.entries('conversation.input.left').find(candidate => candidate.options.id === LOGO_REMOVAL_TOOL_ID)
  if (entry === undefined) throw new Error('expected the logo chip')
  return injected(entry)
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
  readonly sessionServices: ReturnType<typeof logoSessionServices>
  attachments: ComposerAttachment[]
}

type LogoRenameReference = {
  readonly binding: { readonly session: Pick<SessionReference['binding']['session'], 'rename' | 'engage'> }
}

function logoSessionServices() {
  let referenceCount = 0
  const create = vi.fn<ISessions['create']>(async () => LOGO_SESSION)
  const rename = vi.fn<LogoRenameReference['binding']['session']['rename']>(async title => ({
    ok: true, value: { title, seq: SessionSeq(1) },
  }))
  const engage = vi.fn<LogoRenameReference['binding']['session']['engage']>()
  const retain = vi.fn<(target: SessionTarget, options: SessionRetainOptions) => void>()
  const releaseReference = vi.fn()
  const sessions = {
    create,
    async using<T>(
      target: SessionTarget, options: SessionRetainOptions,
      operation: (reference: LogoRenameReference) => T | Promise<T>,
    ): Promise<T> {
      retain(target, options)
      referenceCount += 1
      try {
        return await operation({ binding: { session: { rename, engage } } })
      } finally {
        referenceCount -= 1
        releaseReference(target)
      }
    },
  }
  const openSession = vi.fn<Context['uiWorkspace']['openSession']>()
  const uiWorkspace = { openSession } satisfies Pick<Context['uiWorkspace'], 'openSession'>
  return {
    sessions, uiWorkspace, create, rename, engage, retain, releaseReference, openSession,
    get referenceCount() { return referenceCount },
  }
}

function provideLogo(
  child: Context,
  registered: string[],
  attachments: () => ComposerAttachment[],
  set: ReturnType<typeof vi.fn>,
  release: ReturnType<typeof vi.fn>,
): ReturnType<typeof logoSessionServices> {
  const sessionServices = logoSessionServices()
  child.provide('sessions', sessionServices.sessions)
  child.provide('uiWorkspace', sessionServices.uiWorkspace)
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
  return sessionServices
}

async function openLogoHost(fetchImpl: typeof fetch, prepare?: (ctx: Context) => void): Promise<LogoHost> {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  const registered: string[] = []
  const attachments: ComposerAttachment[] = []
  const set = vi.fn()
  const release = vi.fn()
  const sessionServices = provideLogo(ctx, registered, () => attachments, set, release)
  prepare?.(ctx)
  await startLogoRemoval(ctx, t, fetchImpl)
  return { ctx, inner: ctx, set, release, registered, attachments, sessionServices }
}
