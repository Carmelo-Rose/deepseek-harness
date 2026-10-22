// @vitest-environment jsdom
/** Intake preserves directory identity and requires explicit product confirmation. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FileUploadReceiptId } from '@deepseek-ai/dsh-client-file-upload/types'
import type { ComplianceApi } from '../src/client/api.ts'
import { IntakePanel } from '../src/client/IntakePanel.tsx'
import { mergeFiles, selectedFiles } from '../src/client/files.ts'
import { SESSION, REPORT, capabilities, makeApi, report, t } from './fixtures.client.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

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
    expect(screen.getByText('请确认下方分组和部位，再勾选确认后开始检测')).toBeTruthy()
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
})
