// @vitest-environment jsdom
/** Every intake route (links, uploads, shared drives) reaches its preview, start and failure states when enabled. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComplianceCapabilities, ComplianceDirectory, ComplianceUpload } from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceActionError, type ComplianceApi } from '../src/client/api.ts'
import { IntakePanel, type SourceKind } from '../src/client/IntakePanel.tsx'
import { SESSION, REPORT, capabilities, makeApi, report, t } from './fixtures.client.ts'

const ALL_SOURCES: readonly [SourceKind, ...SourceKind[]] = ['links', 'materials', 'drives']
const ONLINE_ROOT = [{ id: 'p', label: 'P', available: true }, { id: 'z_drive', label: 'Z', available: false }]
const OFFLINE_ROOT = 'P 暂时无法连接'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function renderAll(api: ComplianceApi) {
  const close = vi.fn()
  const openReport = vi.fn()
  const notify = vi.fn()
  render(<IntakePanel sessionId={SESSION} open api={api} inputActions={{ setDraft: vi.fn() }}
    onClose={close} openReport={openReport} notify={notify} t={t}
    sources={ALL_SOURCES} />)
  return { close, openReport, notify }
}

/** Waits for the source probe, then opens the route; the drives tab is the only one that shows the probe result. */
async function openRoute(api: ComplianceApi, route: SourceKind) {
  const view = renderAll(api)
  fireEvent.click(screen.getByRole('tab', { name: t('drives') }))
  await screen.findByRole('button', { name: OFFLINE_ROOT })
  if (route !== 'drives') fireEvent.click(screen.getByRole('tab', { name: t(route) }))
  return view
}

function withCapabilities(limits: Partial<ComplianceCapabilities['limits']> = {}, roots: ComplianceCapabilities['roots'] = capabilities.roots): ComplianceCapabilities {
  return { ...capabilities, roots, limits: { ...capabilities.limits, ...limits } }
}

function fileInput(): HTMLInputElement {
  const input = document.querySelectorAll<HTMLInputElement>('input[type="file"]')[0]
  if (input === undefined) throw new Error('file input missing')
  return input
}

function pick(files: File[]): void { fireEvent.change(fileInput(), { target: { files } }) }

function panel(api: ComplianceApi, open: boolean) {
  return <IntakePanel sessionId={SESSION} open={open} api={api} inputActions={{ setDraft: vi.fn() }}
    onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t}
    sources={ALL_SOURCES} />
}

function echoUpload(): ComplianceApi['upload'] {
  return vi.fn(async (_session: unknown, file: File, relativePath: string): Promise<ComplianceUpload> => ({
    receiptId: `receipt-${file.name}` as ComplianceUpload['receiptId'], relativePath,
  }))
}

/** A directory entry whose listing returns its children once, as the browser's directory reader does. */
function folderOf(name: string, children: unknown[]) {
  let read = false
  return { isFile: false, isDirectory: true, name, createReader: () => ({
    readEntries: (resolve: (batch: unknown[]) => void) => { resolve(read ? [] : children); read = true },
  }) }
}

function fileOf(name: string, failure?: Error) {
  return { isFile: true, isDirectory: false, name, file: (resolve: (file: File) => void, reject: (error: Error) => void) => {
    if (failure !== undefined) reject(failure)
    else resolve(new File([name], name))
  } }
}

describe('intake routes beyond pasted links', () => {
  it('offers the links, materials and drives routes in order and opens each panel', async () => {
    renderAll(makeApi())
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([t('links'), t('materials'), t('drives')])
    fireEvent.click(screen.getByRole('tab', { name: t('materials') }))
    expect(screen.getByRole('group', { name: t('drop') })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: t('drives') }))
    expect(await screen.findByRole('button', { name: OFFLINE_ROOT })).toHaveProperty('disabled', true)
  })

  it('rejects duplicate, oversized and over-count selections with a visible reason and keeps the accepted files', async () => {
    const api = makeApi({ capabilities: vi.fn(async () => withCapabilities({ maxFiles: 2, maxFileBytes: 10 })) })
    const { notify } = await openRoute(api, 'materials')
    pick([new File(['a'], 'a.png')])
    expect(screen.getByText(t('filesCount', { count: 1 }))).toBeTruthy()
    pick([new File(['b'], 'a.png')])
    expect(notify).toHaveBeenLastCalledWith(t('fileDuplicate'))
    pick([new File(['c'], 'b.png'), new File(['d'], 'c.png')])
    expect(notify).toHaveBeenLastCalledWith(t('tooManyFiles'))
    pick([new File(['123456789012'], 'big.png')])
    expect(notify).toHaveBeenLastCalledWith(t('tooLarge'))
    expect(screen.getByText('a.png')).toBeTruthy()
    expect(screen.queryByText('b.png')).toBeNull()
    expect(screen.queryByText('big.png')).toBeNull()
  })

  it('accepts pasted screenshots and dropped folders with nested paths, then removes and clears them', async () => {
    const { notify } = await openRoute(makeApi(), 'materials')
    const dropZone = screen.getByRole('group', { name: t('drop') })
    fireEvent.dragOver(dropZone)
    fireEvent.paste(dropZone, { clipboardData: { files: [] } })
    fireEvent.paste(dropZone, { clipboardData: { files: [new File(['p'], 'paste.png')] } })
    expect(screen.getByText('paste.png')).toBeTruthy()
    fireEvent.drop(dropZone, { dataTransfer: { items: [{ kind: 'file', webkitGetAsEntry: () => folderOf('P1', [fileOf('nested.png')]) }], files: [] } })
    expect(await screen.findByText('P1/nested.png')).toBeTruthy()
    fireEvent.drop(dropZone, { dataTransfer: { items: [], files: [new File(['f'], 'flat.png')] } })
    expect(await screen.findByText('flat.png')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('removeFile', { name: 'paste.png' }) }))
    expect(screen.queryByText('paste.png')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('clearFiles') }))
    expect(screen.queryByText('P1/nested.png')).toBeNull()
    expect(notify).not.toHaveBeenCalled()
  })

  it('reports a dropped folder that exceeds the file-count limit and a folder that cannot be read', async () => {
    const api = makeApi({ capabilities: vi.fn(async () => withCapabilities({ maxFiles: 2 })) })
    const { notify } = await openRoute(api, 'materials')
    const dropZone = screen.getByRole('group', { name: t('drop') })
    fireEvent.drop(dropZone, { dataTransfer: { items: [{ kind: 'file', webkitGetAsEntry: () => folderOf('P2', [fileOf('x1.png'), fileOf('x2.png'), fileOf('x3.png')]) }], files: [] } })
    await waitFor(() => { expect(notify).toHaveBeenLastCalledWith(t('tooManyFiles')) })
    fireEvent.drop(dropZone, { dataTransfer: { items: [{ kind: 'file', webkitGetAsEntry: () => folderOf('P3', [fileOf('bad.png', new Error('denied'))]) }], files: [] } })
    await waitFor(() => { expect(notify).toHaveBeenLastCalledWith(t('fileReadFailed')) })
  })

  it('uploads each file once, previews grouped products, and starts with the confirmed sections and names', async () => {
    const upload = vi.fn(async (_session: unknown, file: File, relativePath: string): Promise<ComplianceUpload> => ({
      receiptId: `receipt-${file.name}` as ComplianceUpload['receiptId'], relativePath,
    }))
    const api = makeApi({ upload })
    const { notify, openReport, close } = await openRoute(api, 'materials')
    pick([new File(['a'], 'a.png')])
    fireEvent.change(screen.getByRole('textbox', { name: t('textLabel') }), { target: { value: '秋冬款' } })
    fireEvent.change(screen.getByRole('textbox', { name: t('nameLabel') }), { target: { value: '秋冬帽' } })
    fireEvent.click(screen.getByLabelText(t('subfolders')))
    fireEvent.click(screen.getByRole('button', { name: t('preview') }))
    await screen.findByRole('region', { name: t('previewTitle') })
    expect(upload).toHaveBeenCalledOnce()
    expect(upload).toHaveBeenCalledWith(SESSION, expect.any(File), 'a.png', expect.any(AbortSignal))
    const materials = { kind: 'materials', files: [{ receiptId: 'receipt-a.png', relativePath: 'a.png' }], grouping: 'subfolders', text: '秋冬款', name: '秋冬帽' }
    expect(api.prepare).toHaveBeenLastCalledWith(SESSION, { source: materials, partOverrides: [] }, expect.any(AbortSignal))

    const part = screen.getByRole('combobox', { name: `${t('part')}: P1/主图/a.png` })
    fireEvent.change(part, { target: { value: 'title' } })
    fireEvent.click(screen.getByRole('button', { name: t('previewAgain') }))
    await waitFor(() => { expect(api.prepare).toHaveBeenCalledTimes(2) })
    expect(upload).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByLabelText(t('confirmGrouping')))
    fireEvent.click(screen.getByRole('button', { name: t('start') }))
    await waitFor(() => { expect(openReport).toHaveBeenCalledWith(REPORT) })
    expect(api.start).toHaveBeenCalledWith(SESSION, { source: materials, partOverrides: [{ relativePath: 'P1/主图/a.png', part: 'title' }] }, expect.any(AbortSignal))
    expect(close).toHaveBeenCalledOnce()
    expect(notify).not.toHaveBeenCalled()
  })

  it('shows upload progress, cancels a pending preview silently, and reports each kind of upload failure', async () => {
    let attempt = 0
    const upload = vi.fn((_session: unknown, _file: File, _path: string, signal: AbortSignal): Promise<ComplianceUpload> => {
      attempt += 1
      if (attempt === 1) return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }) })
      if (attempt === 2) return Promise.reject(new ComplianceActionError('上传被拒'))
      return Promise.reject(new Error('/private/upload/path'))
    })
    const api = makeApi({ upload })
    const { notify } = await openRoute(api, 'materials')
    pick([new File(['a'], 'a.png')])
    fireEvent.click(screen.getByRole('button', { name: t('preview') }))
    expect(await screen.findByText(t('uploading', { current: 1, total: 1 }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('cancel') }))
    await waitFor(() => { expect(screen.queryByText(t('uploading', { current: 1, total: 1 }))).toBeNull() })
    expect(notify).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: t('preview') }))
    await waitFor(() => { expect(notify).toHaveBeenLastCalledWith('上传被拒') })
    fireEvent.click(screen.getByRole('button', { name: t('preview') }))
    await waitFor(() => { expect(notify).toHaveBeenLastCalledWith(t('operationFailed')) })
    expect(screen.getByText('a.png')).toBeTruthy()
    expect(api.prepare).not.toHaveBeenCalled()
  })

  it('explains an empty preview and an unreadable image while keeping the start disabled', async () => {
    const reportProduct = report.products[0]!
    const unreadable = { ...reportProduct, assets: [{ ...reportProduct.assets[0]!, unavailableReason: '图片无法读取' }] }
    const upload = vi.fn(async (_session: unknown, file: File, relativePath: string): Promise<ComplianceUpload> => ({
      receiptId: `receipt-${file.name}` as ComplianceUpload['receiptId'], relativePath,
    }))
    const api = makeApi({
      upload,
      prepare: vi.fn().mockResolvedValueOnce({ products: [unreadable] }).mockResolvedValueOnce({ products: [] }),
    })
    await openRoute(api, 'materials')
    pick([new File(['a'], 'a.png')])
    fireEvent.click(screen.getByRole('button', { name: t('preview') }))
    expect(await screen.findByText('图片无法读取')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('previewAgain') }))
    await waitFor(() => { expect(screen.getAllByText(t('nextEmptyPreview')).length).toBeGreaterThan(1) })
    expect(screen.getByLabelText<HTMLInputElement>(t('confirmGrouping')).disabled).toBe(true)
    expect(screen.getByRole('button', { name: t('previewAgain') })).toBeTruthy()
  })

  it('browses an available shared drive, enters and leaves folders, retries a failed listing, and previews a drive batch', async () => {
    const browse = vi.fn(async (_session: unknown, request: { rootId: string; relativePath: string }): Promise<ComplianceDirectory> => (
      request.relativePath === ''
        ? { relativePath: '', entries: [{ name: 'P1', relativePath: 'P1', directory: true }, { name: 'a.txt', relativePath: 'a.txt', directory: false }] }
        : { relativePath: request.relativePath, entries: [] }
    ))
    const api = makeApi({ capabilities: vi.fn(async () => withCapabilities({}, ONLINE_ROOT)), browse })
    renderAll(api)
    fireEvent.click(screen.getByRole('tab', { name: t('drives') }))
    fireEvent.click(await screen.findByRole('button', { name: `P ${t('online')}` }))
    expect(await screen.findByRole('button', { name: 'P1/' })).toBeTruthy()
    expect(screen.getByText('a.txt')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'P1/' }))
    expect(await screen.findByText(t('folderEmpty'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('parentFolder') }))
    expect(await screen.findByRole('button', { name: 'P1/' })).toBeTruthy()
    browse.mockRejectedValueOnce(new Error('/private/server/path'))
    fireEvent.click(screen.getByRole('button', { name: t('refresh') }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: `P ${t('online')}` }))
    expect(await screen.findByRole('button', { name: 'P1/' })).toBeTruthy()
    expect(document.body.textContent).not.toContain('/private/server/path')

    fireEvent.click(screen.getByLabelText(t('subfolders')))
    fireEvent.click(screen.getByRole('button', { name: t('preview') }))
    await screen.findByRole('region', { name: t('previewTitle') })
    expect(api.prepare).toHaveBeenLastCalledWith(SESSION, {
      source: { kind: 'drive', rootId: 'p', relativePath: '', grouping: 'subfolders' }, partOverrides: [],
    }, expect.any(AbortSignal))
    fireEvent.click(screen.getByLabelText(t('confirmGrouping')))
    fireEvent.click(screen.getByRole('button', { name: t('start') }))
    await waitFor(() => { expect(api.start).toHaveBeenCalledWith(SESSION, {
      source: { kind: 'drive', rootId: 'p', relativePath: '', grouping: 'subfolders' }, partOverrides: [],
    }, expect.any(AbortSignal)) })
  })

  it.each([
    ['capabilities', 'resolves'], ['capabilities', 'rejects'], ['account', 'resolves'], ['account', 'rejects'],
  ] as const)('ignores a %s probe that %s after the panel closed', async (probe, outcome) => {
    const gate = Promise.withResolvers<unknown>()
    const pending = vi.fn(async () => await gate.promise)
    const api = makeApi(probe === 'capabilities' ? { capabilities: pending as ComplianceApi['capabilities'] } : { account: pending as ComplianceApi['account'] })
    const view = render(panel(api, true))
    await waitFor(() => { expect(pending).toHaveBeenCalled() })
    view.rerender(panel(api, false))
    if (outcome === 'resolves') gate.resolve(probe === 'capabilities' ? capabilities : { state: 'logged-in', nick: '公司账号' })
    else gate.reject(new Error('/private/late'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.body.textContent).not.toContain('/private/late')
  })

  it('refuses to add or drop files before the source limits load', async () => {
    const api = makeApi({ capabilities: vi.fn(async () => await new Promise<ComplianceCapabilities>(() => {})) })
    const { notify } = renderAll(api)
    fireEvent.click(screen.getByRole('tab', { name: t('materials') }))
    pick([new File(['a'], 'a.png')])
    expect(notify).toHaveBeenLastCalledWith(t('failed'))
    fireEvent.drop(screen.getByRole('group', { name: t('drop') }), { dataTransfer: { items: [], files: [new File(['b'], 'b.png')] } })
    expect(screen.queryByText('a.png')).toBeNull()
    expect(screen.queryByText('b.png')).toBeNull()
  })

  it('discards a shared-drive listing that settles after a newer folder was chosen, whether it resolves or fails', async () => {
    const gate = { current: Promise.withResolvers<ComplianceDirectory>() }
    const browse = vi.fn(async (_session: unknown, request: { rootId: string; relativePath: string }): Promise<ComplianceDirectory> => (
      request.rootId === 'slow' ? await gate.current.promise
        : { relativePath: '', entries: [{ name: 'fast-folder', relativePath: 'fast-folder', directory: true }] }
    ))
    const api = makeApi({
      capabilities: vi.fn(async () => withCapabilities({}, [{ id: 'slow', label: 'S', available: true }, { id: 'fast', label: 'F', available: true }])),
      browse,
    })
    renderAll(api)
    fireEvent.click(screen.getByRole('tab', { name: t('drives') }))
    fireEvent.click(await screen.findByRole('button', { name: `S ${t('online')}` }))
    fireEvent.click(screen.getByRole('button', { name: `F ${t('online')}` }))
    expect(await screen.findByRole('button', { name: 'fast-folder/' })).toBeTruthy()
    gate.current.resolve({ relativePath: '', entries: [{ name: 'stale-folder', relativePath: 'stale-folder', directory: true }] })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(screen.queryByRole('button', { name: 'stale-folder/' })).toBeNull()

    gate.current = Promise.withResolvers<ComplianceDirectory>()
    fireEvent.click(screen.getByRole('button', { name: `S ${t('online')}` }))
    fireEvent.click(screen.getByRole('button', { name: `F ${t('online')}` }))
    await waitFor(() => { expect(browse).toHaveBeenCalledTimes(4) })
    gate.current.reject(new Error('/private/late'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.body.textContent).not.toContain('/private/late')
  })

  it('keeps a cancelled preview from surfacing its products and ignores files dropped while busy', async () => {
    const prepared = Promise.withResolvers<{ products: typeof report.products }>()
    const api = makeApi({ upload: echoUpload(), prepare: vi.fn(async () => await prepared.promise) })
    await openRoute(api, 'materials')
    pick([new File(['a'], 'a.png')])
    fireEvent.click(screen.getByRole('button', { name: t('preview') }))
    await waitFor(() => { expect(api.prepare).toHaveBeenCalled() })
    const dropZone = screen.getByRole('group', { name: t('drop') })
    expect(fireEvent.dragOver(dropZone)).toBe(true)
    fireEvent.drop(dropZone, { dataTransfer: { items: [], files: [new File(['b'], 'b.png')] } })
    fireEvent.click(screen.getByRole('button', { name: t('cancel') }))
    prepared.resolve({ products: report.products })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(screen.queryByRole('region', { name: t('previewTitle') })).toBeNull()
    expect(screen.queryByText('b.png')).toBeNull()
    expect(fireEvent.dragOver(dropZone)).toBe(false)
  })

  it('drops a folder import the operator navigated away from, and blocks the preview action while a folder is still reading', async () => {
    const { notify } = await openRoute(makeApi({ upload: echoUpload() }), 'materials')
    const dropZone = screen.getByRole('group', { name: t('drop') })
    fireEvent.drop(dropZone, { dataTransfer: { items: [{ kind: 'file', webkitGetAsEntry: () => folderOf('P4', [fileOf('late.png')]) }], files: [] } })
    expect(screen.getByText(t('loading'))).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: t('links') }))
    fireEvent.click(screen.getByRole('tab', { name: t('materials') }))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(screen.queryByText('P4/late.png')).toBeNull()
    fireEvent.drop(dropZone, { dataTransfer: { items: [{ kind: 'file', webkitGetAsEntry: () => folderOf('P5', [fileOf('bad.png', new Error('denied'))]) }], files: [] } })
    fireEvent.click(screen.getByRole('tab', { name: t('links') }))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(notify).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('tab', { name: t('materials') }))
    pick([new File(['a'], 'a.png')])
    fireEvent.click(screen.getByRole('button', { name: t('preview') }))
    await screen.findByRole('region', { name: t('previewTitle') })
    let release: () => void = () => {}
    const currentDropZone = screen.getByRole('group', { name: t('drop') })
    const slowFolder ={ isFile: false, isDirectory: true, name: 'P6', createReader: () => ({ readEntries: (resolve: (batch: unknown[]) => void) => { release = () => { resolve([]) } } }) }
    fireEvent.drop(currentDropZone, { dataTransfer: { items: [{ kind: 'file', webkitGetAsEntry: () => slowFolder }], files: [] } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: t('previewAgain') }).disabled).toBe(true)
    release()
    await waitFor(() => { expect(screen.getByRole('button', { name: t('preview') })).toBeTruthy() })
  })

  it('keeps quiet when a dropped folder fails to read after the operator has switched tabs', async () => {
    const { notify } = await openRoute(makeApi({ upload: echoUpload() }), 'materials')
    let failRead: (error: Error) => void = () => {}
    const heldFolder = { isFile: false, isDirectory: true, name: 'P7', createReader: () => ({ readEntries: (_resolve: (batch: unknown[]) => void, reject: (error: Error) => void) => { failRead = reject } }) }
    fireEvent.drop(screen.getByRole('group', { name: t('drop') }), { dataTransfer: { items: [{ kind: 'file', webkitGetAsEntry: () => heldFolder }], files: [] } })
    fireEvent.click(screen.getByRole('tab', { name: t('links') }))
    failRead(new Error('/private/read'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(notify).not.toHaveBeenCalled()
    expect(screen.queryByText(t('loading'))).toBeNull()
  })

  it('opens the file and folder pickers, accepts folder selections by relative path, and treats an empty change as no selection', async () => {
    const { notify } = await openRoute(makeApi(), 'materials')
    const [fileInputElement, folderInputElement] = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'))
    if (fileInputElement === undefined || folderInputElement === undefined) throw new Error('file inputs missing')
    const openFiles = vi.spyOn(fileInputElement, 'click').mockImplementation(() => {})
    const openFolder = vi.spyOn(folderInputElement, 'click').mockImplementation(() => {})
    fireEvent.click(screen.getByRole('button', { name: t('selectFiles') }))
    fireEvent.click(screen.getByRole('button', { name: t('selectFolder') }))
    expect(openFiles).toHaveBeenCalledOnce()
    expect(openFolder).toHaveBeenCalledOnce()
    const nested = new File(['f'], 'a.png')
    Object.defineProperty(nested, 'webkitRelativePath', { value: 'P5/a.png' })
    fireEvent.change(folderInputElement, { target: { files: [nested] } })
    expect(await screen.findByText('P5/a.png')).toBeTruthy()
    fireEvent.change(fileInputElement, { target: { files: null } })
    fireEvent.change(folderInputElement, { target: { files: null } })
    expect(screen.getByText('P5/a.png')).toBeTruthy()
    expect(notify).not.toHaveBeenCalled()
  })

  it('retries a failed source probe, and refreshes a shared drive that has no folder selected without listing anything', async () => {
    const capabilitiesMock = vi.fn().mockRejectedValueOnce(new Error('/private/probe')).mockResolvedValue(capabilities)
    const api = makeApi({ capabilities: capabilitiesMock as ComplianceApi['capabilities'] })
    renderAll(api)
    expect(await screen.findByRole('alert')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('retry') }))
    await waitFor(() => { expect(capabilitiesMock).toHaveBeenCalledTimes(2) })
    fireEvent.click(screen.getByRole('tab', { name: t('drives') }))
    await screen.findByRole('button', { name: OFFLINE_ROOT })
    fireEvent.click(screen.getByRole('button', { name: t('refresh') }))
    expect(api.browse).not.toHaveBeenCalled()
  })

  it('explains that no shared drive is configured when the deployment lists none', async () => {
    renderAll(makeApi({ capabilities: vi.fn(async () => withCapabilities({}, [])) }))
    fireEvent.click(screen.getByRole('tab', { name: t('drives') }))
    expect(await screen.findByText(t('rootsEmpty'))).toBeTruthy()
  })
})
