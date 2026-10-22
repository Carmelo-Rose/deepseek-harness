// @vitest-environment jsdom
/** Intake preserves directory identity and requires explicit product confirmation. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FileUploadReceiptId } from '@deepseek-ai/dsh-client-file-upload/types'
import { ComplianceActionError, type ComplianceApi } from '../src/client/api.ts'
import { IntakePanel, driveSource } from '../src/client/IntakePanel.tsx'
import { mergeFiles, selectedFiles } from '../src/client/files.ts'
import { SESSION, REPORT, capabilities, makeApi, report, t } from './fixtures.client.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function delayedFolder(name = 'slow') {
  let complete: FileSystemEntriesCallback | undefined
  let fail: ErrorCallback | undefined
  const file = new File(['image'], 'a.png', { type: 'image/png' })
  const entry = { name: file.name, isFile: true, isDirectory: false,
    file: (success: FileCallback) => { success(file) },
  } as FileSystemFileEntry
  let first = true
  return {
    transfer: { items: [{ kind: 'file', webkitGetAsEntry: () => ({ name, isDirectory: true, isFile: false,
      createReader: () => ({ readEntries: (success: FileSystemEntriesCallback, failure: ErrorCallback) => {
        if (first) { first = false; complete = success; fail = failure } else success([])
      } }),
    }) }], files: [] },
    finish: () => { if (complete === undefined) throw new Error('directory read has not started'); complete([entry]) },
    reject: () => { if (fail === undefined) throw new Error('directory read has not started'); fail(new DOMException('unreadable')) },
  }
}

describe('material intake', () => {
  it('keeps same-named files in distinct product folders', () => {
    const first = new File(['first'], 'a.png')
    const second = new File(['second'], 'a.png')
    Object.defineProperty(first, 'webkitRelativePath', { value: 'P1/主图/a.png' })
    Object.defineProperty(second, 'webkitRelativePath', { value: 'P2/主图/a.png' })
    const files = selectedFiles([first, second])
    expect(mergeFiles(files, [files[0]!]).map(item => item.relativePath)).toEqual(['P1/主图/a.png', 'P2/主图/a.png'])
  })

  it('previews grouping, confirms image roles, then starts with the receiving upload receipt', async () => {
    const api = makeApi({ upload: vi.fn<ComplianceApi['upload']>(async (_session, _file, relativePath) => ({ receiptId: 'receipt-one' as FileUploadReceiptId, relativePath })) })
    const openReport = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={openReport} notify={vi.fn()} t={t} />)
    await waitFor(() => { expect(api.capabilities).toHaveBeenCalledOnce() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const file = new File(['image'], 'a.png', { type: 'image/png' })
    Object.defineProperty(file, 'webkitRelativePath', { value: 'P1/主图/a.png' })
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (input === null) throw new Error('file input missing')
    fireEvent.change(input, { target: { files: [file] } })
    fireEvent.click(screen.getByRole('radio', { name: '一级子文件夹分别作为商品' }))
    expect(screen.queryByRole('button', { name: '开始检测' })).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '预览并确认' }).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await screen.findByText('P1')
    expect(api.start).not.toHaveBeenCalled()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(true)
    expect(screen.getByText('确认商品分组和部位后，勾选下方确认框')).toBeTruthy()
    fireEvent.change(screen.getByRole('combobox', { name: '图片或文字的部位: P1/主图/a.png' }), { target: { value: 'detail' } })
    fireEvent.click(screen.getByRole('checkbox', { name: '我已确认商品分组和图片部位' }))
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(openReport).toHaveBeenCalledWith(REPORT) })
    expect(api.upload).toHaveBeenCalledOnce()
    expect(api.start).toHaveBeenCalledWith(SESSION, {
      source: { kind: 'materials', files: [{ receiptId: 'receipt-one', relativePath: 'P1/主图/a.png' }], grouping: 'subfolders' },
      partOverrides: [{ relativePath: 'P1/主图/a.png', part: 'detail' }],
    }, expect.any(AbortSignal))
  })

  it('reprobes unavailable drives on refresh without reopening the plugin', async () => {
    let online = false
    const api = makeApi({ capabilities: vi.fn(async () => ({ ...capabilities, roots: [{ id: 'p', label: 'P', available: online }] })),
      browse: vi.fn(async () => ({ relativePath: '', entries: [{ name: 'P1', relativePath: 'P1', directory: true }] })) })
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '公司共享盘' }))
    const offline = await screen.findByRole<HTMLButtonElement>('button', { name: 'P 暂时无法连接' })
    expect(offline.disabled).toBe(true)
    online = true
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    const available = await screen.findByRole<HTMLButtonElement>('button', { name: 'P 可读取' })
    expect(available.disabled).toBe(false)
    fireEvent.click(available)
    await screen.findByRole('button', { name: 'P1/' })
    expect(api.browse).toHaveBeenCalledWith(SESSION, { rootId: 'p', relativePath: '' }, expect.any(AbortSignal))
  })

  it('checks pasted text without requiring a file upload', async () => {
    const api = makeApi()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    fireEvent.change(screen.getByRole('textbox', { name: '标题或文案' }), { target: { value: '名创优品 MINISO' } })
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await screen.findByText('P1')
    fireEvent.click(screen.getByRole('checkbox', { name: '我已确认商品分组和图片部位' }))
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(api.start).toHaveBeenCalled() })
    expect(api.upload).not.toHaveBeenCalled()
    expect(api.start).toHaveBeenCalledWith(SESSION, { source: { kind: 'materials', files: [], grouping: 'single', text: '名创优品 MINISO' }, partOverrides: [] }, expect.any(AbortSignal))
  })

  it('discards a canceled preview that settles late and allows an explicit retry', async () => {
    type Prepared = Awaited<ReturnType<ComplianceApi['prepare']>>
    let complete: ((value: Prepared) => void) | undefined
    const prepare = vi.fn<ComplianceApi['prepare']>(async () => ({ products: report.products }))
    prepare.mockImplementationOnce(async () => await new Promise<Prepared>((resolve) => { complete = resolve }))
    const api = makeApi({ prepare })
    const notify = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={notify} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    fireEvent.change(screen.getByRole('textbox', { name: '标题或文案' }), { target: { value: '名创优品 MINISO' } })
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await waitFor(() => { expect(prepare).toHaveBeenCalledOnce() })
    const signal = prepare.mock.calls[0]?.[2]
    if (signal === undefined || complete === undefined) throw new Error('preview did not begin')
    fireEvent.click(screen.getByRole('tab', { name: '淘宝链接' }))
    expect(screen.getByRole('tab', { name: '图片与文案' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(signal.aborted).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '预览并确认' }).disabled).toBe(true)
    expect(prepare).toHaveBeenCalledOnce()
    const settle = complete
    await act(async () => { settle({ products: report.products }); await Promise.resolve() })
    expect(screen.queryByRole('region', { name: '确认商品与图片部位' })).toBeNull()
    expect(screen.queryByRole('button', { name: '开始检测' })).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '预览并确认' }).disabled).toBe(false)
    expect(notify).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await screen.findByText('P1')
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: '我已确认商品分组和图片部位' }).checked).toBe(false)
    expect(api.start).not.toHaveBeenCalled()
  })

  it('accepts a pasted screenshot without starting or previewing automatically', async () => {
    const api = makeApi()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    await waitFor(() => { expect(api.capabilities).toHaveBeenCalledOnce() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    fireEvent.paste(screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' }), {
      clipboardData: { files: [new File(['image'], 'clipboard.png', { type: 'image/png' })] },
    })
    expect(screen.getByText('clipboard.png')).toBeTruthy()
    expect(api.start).not.toHaveBeenCalled()
    expect(api.prepare).not.toHaveBeenCalled()
  })

  it('keeps the selected materials and explains a dropped folder read failure', async () => {
    const api = makeApi()
    const notify = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={notify} t={t} />)
    await waitFor(() => { expect(api.capabilities).toHaveBeenCalledOnce() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const target = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    fireEvent.paste(target, { clipboardData: { files: [new File(['image'], 'retained.png', { type: 'image/png' })] } })
    fireEvent.drop(target, { dataTransfer: {
      items: [{ kind: 'file', webkitGetAsEntry: () => ({
        name: 'unreadable', isDirectory: true, isFile: false,
        createReader: () => ({ readEntries: (_success: FileSystemEntriesCallback, failure: ErrorCallback) => {
          failure(new DOMException('private-host-details', 'NotReadableError'))
        } }),
      }) }], files: [],
    } })
    await waitFor(() => { expect(notify).toHaveBeenCalledWith('文件夹读取没有完成，请检查文件是否可访问后重新选择') })
    expect(screen.getByText('retained.png')).toBeTruthy()
    expect(notify).not.toHaveBeenCalledWith('文件数量超过本批次限制，请减少后重试')
    expect(document.body.textContent).not.toContain('private-host-details')
    expect(api.prepare).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
  })
  it('keeps intake closed until opened and retries a failed source probe', async () => {
    const api = makeApi({ capabilities: vi.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValue(capabilities) })
    const props = { sessionId: SESSION, api, onClose: vi.fn(), openReport: vi.fn(), notify: vi.fn(), t }
    const view = render(<IntakePanel {...props} open={false} />)
    expect(api.capabilities).not.toHaveBeenCalled()
    view.rerender(<IntakePanel {...props} open />)
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(api.capabilities).toHaveBeenCalledTimes(2) })
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(props.onClose).toHaveBeenCalled()
  })

  it('enforces file limits and lets the user remove, clear, and reselect files', async () => {
    const notify = vi.fn()
    const api = makeApi({ capabilities: vi.fn(async () => ({ ...capabilities,
      limits: { ...capabilities.limits, maxFiles: 2, maxFileBytes: 4, maxTotalBytes: 5 },
    })) })
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={notify} t={t} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const inputs = document.querySelectorAll<HTMLInputElement>('input[type="file"]')
    const ordinary = inputs[0]!, folder = inputs[1]!
    const fileClick = vi.spyOn(ordinary, 'click')
    const folderClick = vi.spyOn(folder, 'click')
    fireEvent.click(screen.getByRole('button', { name: '选择文件或 ZIP' }))
    fireEvent.click(screen.getByRole('button', { name: '选择整个文件夹' }))
    expect(fileClick).toHaveBeenCalledOnce()
    expect(folderClick).toHaveBeenCalledOnce()
    fireEvent.change(ordinary, { target: { files: [new File(['12345'], 'large.png')] } })
    expect(notify).toHaveBeenLastCalledWith('文件大小超过本批次限制，请减少后重试')
    fireEvent.change(folder, { target: { files: [new File(['123'], 'a.png'), new File(['123'], 'b.png')] } })
    expect(notify).toHaveBeenLastCalledWith('文件大小超过本批次限制，请减少后重试')
    fireEvent.change(ordinary, { target: { files: [new File([], 'a'), new File([], 'b'), new File([], 'c')] } })
    expect(notify).toHaveBeenLastCalledWith('文件数量超过本批次限制，请减少后重试')
    fireEvent.change(folder, { target: { files: [new File(['1'], 'a.png')] } })
    fireEvent.change(ordinary, { target: { files: [new File(['1'], 'a.png')] } })
    expect(notify).toHaveBeenLastCalledWith('相同路径的文件已保留，其他目录中的同名文件不受影响')
    fireEvent.click(screen.getByRole('button', { name: '移除 a.png' }))
    expect(screen.queryByText('a.png')).toBeNull()
    fireEvent.change(ordinary, { target: { files: [new File(['1'], 'b.png')] } })
    fireEvent.click(screen.getByRole('button', { name: '清空文件' }))
    expect(screen.queryByText('b.png')).toBeNull()
    fireEvent.change(ordinary, { target: { files: null } })
    fireEvent.change(folder, { target: { files: null } })
  })

  it('preserves a batch name and reports an empty preview without allowing confirmation', async () => {
    const api = makeApi({ prepare: vi.fn(async () => ({ products: [] })) })
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    fireEvent.click(screen.getByText('批次名称（选填）'))
    fireEvent.change(screen.getByRole('textbox', { name: '商品或批次名称（选填）' }), { target: { value: '  待检查商品  ' } })
    fireEvent.change(screen.getByRole('textbox', { name: '标题或文案' }), { target: { value: '标题' } })
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await screen.findByRole('heading', { name: '确认商品与图片部位' })
    expect(vi.mocked(api.prepare).mock.calls[0]?.[1].source).toMatchObject({ name: '待检查商品', text: '标题' })
    expect(screen.getByRole<HTMLInputElement>('checkbox').disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '重新预览' }))
    await waitFor(() => { expect(api.prepare).toHaveBeenCalledTimes(2) })
  })

  it('browses read-only drive folders, retains a failed listing, refreshes, and starts the confirmed folder', async () => {
    const api = makeApi({ capabilities: vi.fn(async () => ({ ...capabilities, roots: [{ id: 'p', label: 'P', available: true }] })),
      browse: vi.fn<ComplianceApi['browse']>(async (_session, request) => ({ relativePath: request.relativePath,
        entries: request.relativePath === '' ? [{ name: 'P1', relativePath: 'P1', directory: true }, { name: 'readme.txt', relativePath: 'readme.txt', directory: false }] : [] })),
    })
    const openReport = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={openReport} notify={vi.fn()} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '公司共享盘' }))
    fireEvent.click(await screen.findByRole('button', { name: 'P 可读取' }))
    fireEvent.click(await screen.findByRole('button', { name: 'P1/' }))
    await screen.findByText('文件夹为空')
    vi.mocked(api.browse).mockRejectedValueOnce(new Error('private-directory'))
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    await screen.findByRole('alert')
    expect(screen.getByText('文件夹为空')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    await waitFor(() => { expect(api.browse).toHaveBeenCalledTimes(4) })
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await screen.findByText('P1')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(openReport).toHaveBeenCalledWith(REPORT) })
    expect(api.start).toHaveBeenCalledWith(SESSION, { source: { kind: 'drive', rootId: 'p', relativePath: 'P1', grouping: 'single' }, partOverrides: [] }, expect.any(AbortSignal))
  })

  it('keeps history scoped to this chat and opens the selected saved report', async () => {
    const api = makeApi({ list: vi.fn(async () => [{ reportId: REPORT, products: 1, findings: 2, state: 'completed' as const }]),
      capabilities: vi.fn(async () => ({ ...capabilities, roots: [] })),
    })
    const openReport = vi.fn(), close = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={close} openReport={openReport} notify={vi.fn()} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '公司共享盘' }))
    await screen.findByText('当前未配置共享盘，可先上传素材')
    fireEvent.click(screen.getByText('本次对话的检测报告'))
    fireEvent.click(await screen.findByRole('button', { name: '查看报告' }))
    expect(openReport).toHaveBeenCalledWith(REPORT)
    expect(close).toHaveBeenCalledOnce()
    expect(api.start).not.toHaveBeenCalled()
  })

  it.each(['resolve', 'reject'] as const)('ignores a source probe that %s after its owner closes', async (outcome) => {
    let finish: (() => void) | undefined
    const api = makeApi({ capabilities: vi.fn<ComplianceApi['capabilities']>(async () => await new Promise((resolve, reject) => {
      finish = () => { if (outcome === 'resolve') resolve(capabilities); else reject(new Error('private')) }
    })) })
    const notify = vi.fn()
    const view = render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={notify} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    fireEvent.dragOver(zone)
    fireEvent.paste(zone, { clipboardData: { files: [new File([], 'before-probe.png')] } })
    expect(notify).toHaveBeenCalledWith('读取失败，请刷新后重试')
    fireEvent.paste(zone, { clipboardData: { files: [] } })
    fireEvent.drop(zone, { dataTransfer: { items: [], files: [] } })
    view.unmount()
    await act(async () => { finish?.() })
    expect(notify).toHaveBeenCalledOnce()
  })

  it('keeps controls inert while starting and discards a canceled start that settles late', async () => {
    let finish: ((value: Awaited<ReturnType<ComplianceApi['start']>>) => void) | undefined
    const api = makeApi({ start: vi.fn<ComplianceApi['start']>(async () => await new Promise((resolve) => { finish = resolve })) })
    const close = vi.fn(), openReport = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={close} openReport={openReport} notify={vi.fn()} t={t} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'https://item.taobao.com/item.htm?id=123' } })
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(api.start).toHaveBeenCalledOnce() })
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await act(async () => { finish?.({ reportId: REPORT, jobId: 'late' }) })
    expect(openReport).not.toHaveBeenCalled()
  })

  it('contains preparation failures, including a rejection after cancellation', async () => {
    let reject: ((reason: Error) => void) | undefined
    const prepare = vi.fn<ComplianceApi['prepare']>().mockRejectedValueOnce(new ComplianceActionError('本地提示'))
      .mockRejectedValueOnce(new Error('private')).mockImplementationOnce(async () => await new Promise((_resolve, failure) => { reject = failure }))
    const api = makeApi({ prepare }), notify = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={notify} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    fireEvent.change(screen.getByRole('textbox', { name: '标题或文案' }), { target: { value: '待检查' } })
    for (const message of ['本地提示', '操作没有完成，请稍后重试']) {
      fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
      await waitFor(() => { expect(notify).toHaveBeenLastCalledWith(message) })
    }
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await waitFor(() => { expect(reject).toBeTypeOf('function') })
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    fireEvent.dragOver(zone)
    fireEvent.drop(zone, { dataTransfer: { items: [], files: [] } })
    fireEvent.paste(zone, { clipboardData: { files: [new File([], 'ignored.png')] } })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await act(async () => { reject?.(new Error('aborted-private')) })
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it.each(['resolve', 'reject'] as const)('ignores a superseded drive browse that %s late', async (outcome) => {
    let finish: (() => void) | undefined
    const browse = vi.fn<ComplianceApi['browse']>().mockImplementationOnce(async () => await new Promise((resolve, reject) => {
      finish = () => { if (outcome === 'resolve') resolve({ relativePath: 'old', entries: [] }); else reject(new Error('old')) }
    })).mockResolvedValue({ relativePath: 'new', entries: [] })
    const api = makeApi({ browse, capabilities: vi.fn(async () => ({ ...capabilities, roots: [
      { id: 'p', label: 'P', available: true }, { id: 'z', label: 'Z', available: true },
    ] })) })
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '公司共享盘' }))
    fireEvent.click(await screen.findByRole('button', { name: 'P 可读取' }))
    fireEvent.click(screen.getByRole('button', { name: 'Z 可读取' }))
    await screen.findByText('Z/new')
    await act(async () => { finish?.() })
    expect(screen.getByText('Z/new')).toBeTruthy()
    expect(screen.queryByText('P/old')).toBeNull()
  })

  it('lists unavailable preview material and rejects an over-limit directory drop', async () => {
    const product = report.products[0]!
    const api = makeApi({ capabilities: vi.fn(async () => ({ ...capabilities, limits: { ...capabilities.limits, maxFiles: 1 } })),
      prepare: vi.fn(async () => ({ products: [{ ...product, assets: product.assets.map(asset => ({ ...asset, unavailableReason: '文件损坏' })) }] })),
    })
    const notify = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={notify} t={t} />)
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    await act(async () => { await Promise.resolve() })
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    let read = false
    const entry = (name: string): FileSystemFileEntry => ({
      name, isFile: true, isDirectory: false, file: (success: FileCallback) => { success(new File([], name)) },
    } as FileSystemFileEntry)
    fireEvent.drop(zone, { dataTransfer: { items: [{ kind: 'file', webkitGetAsEntry: () => ({ name: 'folder', isDirectory: true, isFile: false,
      createReader: () => ({ readEntries: (success: FileSystemEntriesCallback) => {
        const values = read ? [] : [entry('a.png'), entry('b.png')]; read = true; success(values)
      } }),
    }) }], files: [] } })
    await waitFor(() => { expect(notify).toHaveBeenCalledWith('文件数量超过本批次限制，请减少后重试') })
    fireEvent.change(screen.getByRole('textbox', { name: '标题或文案' }), { target: { value: '文案' } })
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await screen.findByText('文件损坏')
  })

  it('requires a selected drive root and folder before constructing a source', () => {
    expect(() => driveSource('', { relativePath: '', entries: [] }, 'single')).toThrow('root-required')
    expect(() => driveSource('p', null, 'single')).toThrow('root-required')
    expect(driveSource('p', { relativePath: 'P1', entries: [] }, 'subfolders')).toEqual({ kind: 'drive', rootId: 'p', relativePath: 'P1', grouping: 'subfolders' })
  })

  it('admits one start when clicks arrive before the disabled state is committed', async () => {
    let finish: ((value: Awaited<ReturnType<ComplianceApi['start']>>) => void) | undefined
    const api = makeApi({ start: vi.fn<ComplianceApi['start']>(async () => await new Promise((resolve) => { finish = resolve })) })
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'https://item.taobao.com/item.htm?id=1' } })
    const button = screen.getByRole('button', { name: '开始检测' })
    await act(async () => { button.click(); button.click(); await Promise.resolve() })
    expect(api.start).toHaveBeenCalledOnce()
    expect((button as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { finish?.({ reportId: REPORT, jobId: 'one' }) })
  })

  it.each(['paste', 'picker'] as const)('merges a late directory import with a concurrent %s selection', async (addition) => {
    const api = makeApi()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    const folder = delayedFolder()
    fireEvent.drop(zone, { dataTransfer: folder.transfer })
    const file = new File(['new'], 'b.png')
    if (addition === 'paste') fireEvent.paste(zone, { clipboardData: { files: [file] } })
    else fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [file] } })
    await act(async () => { folder.finish() })
    expect(screen.getByText('slow/a.png')).toBeTruthy()
    expect(screen.getByText('b.png')).toBeTruthy()
    expect(screen.getByText('已选择 2 个文件')).toBeTruthy()
  })

  it('does not restore a directory import after the selected materials are cleared', async () => {
    const api = makeApi()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    fireEvent.paste(zone, { clipboardData: { files: [new File(['keep'], 'old.png')] } })
    const folder = delayedFolder()
    fireEvent.drop(zone, { dataTransfer: folder.transfer })
    fireEvent.click(screen.getByRole('button', { name: '清空文件' }))
    await act(async () => { folder.finish() })
    expect(screen.queryByText('slow/a.png')).toBeNull()
    expect(screen.queryByText('old.png')).toBeNull()
  })

  it('blocks a confirmed start while a newly dropped directory is still reading', async () => {
    const api = makeApi()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    fireEvent.change(screen.getByRole('textbox', { name: '标题或文案' }), { target: { value: '文字' } })
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await screen.findByText('P1')
    fireEvent.click(screen.getByRole('checkbox'))
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    const folder = delayedFolder()
    const start = screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' })
    const preview = screen.getByRole<HTMLButtonElement>('button', { name: '重新预览' })
    await act(async () => { fireEvent.drop(zone, { dataTransfer: folder.transfer }); start.click(); preview.click() })
    expect(start.disabled).toBe(true)
    expect(api.prepare).toHaveBeenCalledOnce()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '重新预览' }).disabled).toBe(true)
    await act(async () => { folder.finish() })
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(api.start).not.toHaveBeenCalled()
  })

  it('keeps all concurrent directory imports pending until the final read settles', async () => {
    const api = makeApi()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    fireEvent.change(screen.getByRole('textbox', { name: '标题或文案' }), { target: { value: '文字' } })
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    const first = delayedFolder('first'), second = delayedFolder('second')
    fireEvent.drop(zone, { dataTransfer: first.transfer })
    fireEvent.drop(zone, { dataTransfer: second.transfer })
    await act(async () => { first.finish() })
    expect(screen.getByText('first/a.png')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '预览并确认' }).disabled).toBe(true)
    expect(screen.getByText('正在读取')).toBeTruthy()
    await act(async () => { second.finish() })
    expect(screen.getByText('second/a.png')).toBeTruthy()
    expect(screen.getByText('已选择 2 个文件')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '预览并确认' }).disabled).toBe(false)
  })

  it('does not let a discarded directory completion unlock a newer import', async () => {
    const api = makeApi()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={vi.fn()} t={t} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    fireEvent.paste(zone, { clipboardData: { files: [new File([], 'old.png')] } })
    const first = delayedFolder('discarded'), second = delayedFolder('retained')
    fireEvent.drop(zone, { dataTransfer: first.transfer })
    fireEvent.click(screen.getByRole('button', { name: '清空文件' }))
    fireEvent.drop(zone, { dataTransfer: second.transfer })
    fireEvent.change(screen.getByRole('textbox', { name: '标题或文案' }), { target: { value: '文字' } })
    await act(async () => { first.finish() })
    expect(screen.queryByText('discarded/a.png')).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '预览并确认' }).disabled).toBe(true)
    await act(async () => { second.finish() })
    expect(screen.getByText('retained/a.png')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '预览并确认' }).disabled).toBe(false)
  })

  it.each(['source', 'close', 'session', 'unmount'] as const)('discards a late directory result after %s changes its owner', async (change) => {
    const api = makeApi(), notify = vi.fn(), close = vi.fn()
    const props = { sessionId: SESSION, open: true, api, onClose: close, openReport: vi.fn(), notify, t }
    const view = render(<IntakePanel {...props} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const folder = delayedFolder()
    fireEvent.drop(screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' }), { dataTransfer: folder.transfer })
    if (change === 'source') {
      fireEvent.click(screen.getByRole('tab', { name: '淘宝链接' }))
      fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    } else if (change === 'close') {
      fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[1]!)
      expect(close).toHaveBeenCalledOnce()
      view.rerender(<IntakePanel {...props} open={false} />)
      view.rerender(<IntakePanel {...props} />)
    } else if (change === 'session') view.rerender(<IntakePanel {...props} sessionId={'other-session' as typeof SESSION} />)
    else view.unmount()
    await act(async () => { folder.finish() })
    expect(screen.queryByText('slow/a.png')).toBeNull()
    expect(notify).not.toHaveBeenCalled()
    expect(api.prepare).not.toHaveBeenCalled()
  })

  it('suppresses a discarded directory error and validates late files against the latest selection', async () => {
    const api = makeApi({ capabilities: vi.fn(async () => ({ ...capabilities, limits: { ...capabilities.limits, maxFiles: 1 } })) })
    const notify = vi.fn()
    render(<IntakePanel sessionId={SESSION} open api={api} onClose={vi.fn()} openReport={vi.fn()} notify={notify} t={t} />)
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const zone = screen.getByRole('group', { name: '拖入图片、文件夹或 ZIP，也可以在这里粘贴截图' })
    const discarded = delayedFolder('discarded')
    fireEvent.drop(zone, { dataTransfer: discarded.transfer })
    fireEvent.paste(zone, { clipboardData: { files: [new File([], 'old.png')] } })
    fireEvent.click(screen.getByRole('button', { name: '清空文件' }))
    await act(async () => { discarded.reject() })
    expect(notify).not.toHaveBeenCalled()
    const retained = delayedFolder('retained')
    fireEvent.drop(zone, { dataTransfer: retained.transfer })
    fireEvent.paste(zone, { clipboardData: { files: [new File([], 'b.png')] } })
    await act(async () => { retained.finish() })
    expect(screen.getByText('b.png')).toBeTruthy()
    expect(screen.queryByText('retained/a.png')).toBeNull()
    expect(notify).toHaveBeenCalledWith('文件数量超过本批次限制，请减少后重试')
    expect(screen.queryByText('正在读取')).toBeNull()
  })

})
