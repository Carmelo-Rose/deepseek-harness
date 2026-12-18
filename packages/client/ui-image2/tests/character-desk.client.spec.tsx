// @vitest-environment jsdom
/** The in-workbench character desk: closed by default; only the latest run stays in results. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { CharacterDesk } from '../src/client/CharacterDesk.tsx'
import { characterDeskWindow, closeCharacterDesk } from '../src/client/character-desk-window.ts'
import { zh } from '../src/client/locales.ts'

const SESSION = 's1' as SessionId

const downloadImage = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../src/client/download-image.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/client/download-image.ts')>()
  return { ...actual, downloadImage }
})

afterEach(() => {
  cleanup()
  closeCharacterDesk()
  downloadImage.mockReset()
})

const t = makeTranslate(zh)

const desk = {
  t,
  sessionId: SESSION,
}

async function fillReferences() {
  const region = await screen.findByRole('region', { name: '爆款主图工作台' })
  const inputs = [...region.querySelectorAll('input[type="file"]')]
  for (const index of [0, 1, 2]) {
    const input = inputs[index]
    expect(input).toBeTruthy()
    if (input === undefined) continue
    fireEvent.change(input, {
      target: { files: [new File([Uint8Array.of(0)], `slot-${String(index)}.png`, { type: 'image/png' })] },
    })
  }
  await waitFor(() => {
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '生成角色图 (3/3)' }).disabled).toBe(false)
  })
}

describe('character desk', () => {
  it('stays closed until opened and offers only the kernel ratios and counts', async () => {
    render(<CharacterDesk {...{ ...desk, generate: vi.fn() }} />)
    expect(screen.queryByRole('region', { name: '爆款主图工作台' })).toBeNull()
    characterDeskWindow.set(SESSION)
    expect(await screen.findByRole('region', { name: '爆款主图工作台' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '返回主页' })).toBeTruthy()
    expect(document.documentElement.hasAttribute('data-character-desk')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '返回主页' }))
    expect(screen.queryByRole('region', { name: '爆款主图工作台' })).toBeNull()
    expect(document.documentElement.hasAttribute('data-character-desk')).toBe(false)
    characterDeskWindow.set(SESSION)
    expect(await screen.findByRole('region', { name: '爆款主图工作台' })).toBeTruthy()
    for (const ratio of ['1:1', '3:4', '9:16', '4:3', '16:9']) {
      expect(screen.getByRole('button', { name: ratio })).toBeTruthy()
    }
    expect(screen.queryByRole('button', { name: '2:3' })).toBeNull()
    expect(screen.getByRole('button', { name: '1张' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '2张' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '4张' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '3张' })).toBeNull()
    const style = screen.getByRole('combobox', { name: '画风' })
    expect([...style.querySelectorAll('option')].map(option => option.textContent)).toEqual([
      '写实人像写真',
      '角色设定集立绘（纯白底）',
    ])
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '生成角色图 (0/3)' }).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: '换一个' })).toBeNull()
  })

  it('stays out of a session that did not open it', () => {
    characterDeskWindow.set(SESSION)
    render(<CharacterDesk {...{ ...desk, sessionId: 'other' as SessionId, generate: vi.fn() }} />)
    expect(screen.queryByRole('region', { name: '爆款主图工作台' })).toBeNull()
    expect(document.documentElement.hasAttribute('data-character-desk')).toBe(false)
  })

  it('keeps the latest finished run in results and moves earlier finishes into history', async () => {
    const first = { ok: true as const, value: { images: ['data:image/png;base64,QQ=='], model: 'gpt-image-2.5' } }
    const second = {
      ok: true as const,
      value: { images: ['data:image/png;base64,Qg==', 'data:image/png;base64,Qw=='], model: 'gpt-image-2.5' },
    }
    let finishFirst: (value: typeof first) => void = () => undefined
    let finishSecond: (value: typeof second) => void = () => undefined
    const generate = vi.fn()
      .mockImplementationOnce(() => new Promise<typeof first>((resolve) => { finishFirst = resolve }))
      .mockImplementationOnce(() => new Promise<typeof second>((resolve) => { finishSecond = resolve }))
    characterDeskWindow.set(SESSION)
    render(<CharacterDesk {...{ ...desk, generate }} />)
    await fillReferences()
    fireEvent.click(screen.getByRole('button', { name: '生成角色图 (3/3)' }))
    expect(screen.getByText('正在生成')).toBeTruthy()
    finishFirst(first)
    const resultsSection = screen.getByText('生成结果').closest('section')
    expect(resultsSection).toBeTruthy()
    if (resultsSection === null) return
    const latestOpen = await within(resultsSection).findByRole('button', { name: '放大查看' })
    expect(within(resultsSection).getByRole('img')).toBeTruthy()
    // Persisted, but hidden from 生成记录 while it is still the latest result.
    expect(screen.getByText('生成记录 (0)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '2张' }))
    fireEvent.click(screen.getByRole('button', { name: '生成角色图 (3/3)' }))
    expect(await screen.findByText('生成记录 (1)')).toBeTruthy()
    expect(screen.getAllByText('正在生成')).toHaveLength(2)
    expect(latestOpen.isConnected).toBe(false)
    finishSecond(second)
    const historyTitle = await screen.findByText('生成记录 (1)')
    const historySection = historyTitle.closest('section')
    expect(historySection).toBeTruthy()
    if (historySection === null) return
    expect(within(historySection).getAllByRole('img')).toHaveLength(1)
    expect(within(historySection).getByRole('img').getAttribute('src')).toBe('data:image/png;base64,QQ==')
    expect(screen.queryByText('正在生成')).toBeNull()
    await waitFor(() => {
      expect(within(resultsSection).getAllByRole('img')).toHaveLength(2)
    })
    expect(within(resultsSection).getAllByRole('img')[0]!.getAttribute('src')).toBe('data:image/png;base64,Qg==')
    // Latest run stays in results, so history still only shows the earlier picture.
    expect(screen.getByText('生成记录 (1)')).toBeTruthy()
    fireEvent.click(within(historySection).getByRole('button', { name: '下载到本地' }))
    expect(downloadImage).toHaveBeenCalledWith('data:image/png;base64,QQ==', 'character-1.png', 'image/png')
    expect(generate).toHaveBeenCalledTimes(2)
  })

  it('shows older overlapping runs in history while the latest stays in results', async () => {
    const first = { ok: true as const, value: { images: ['data:image/png;base64,QQ=='], model: 'gpt-image-2.5' } }
    const second = { ok: true as const, value: { images: ['data:image/png;base64,Qg=='], model: 'gpt-image-2.5' } }
    let finishFirst: (value: typeof first) => void = () => undefined
    let finishSecond: (value: typeof second) => void = () => undefined
    const generate = vi.fn()
      .mockImplementationOnce(() => new Promise<typeof first>((resolve) => { finishFirst = resolve }))
      .mockImplementationOnce(() => new Promise<typeof second>((resolve) => { finishSecond = resolve }))
    characterDeskWindow.set(SESSION)
    render(<CharacterDesk {...{ ...desk, generate }} />)
    await fillReferences()
    fireEvent.click(screen.getByRole('button', { name: '生成角色图 (3/3)' }))
    fireEvent.click(screen.getByRole('button', { name: '生成角色图 (3/3)' }))
    // Latest pending in 生成结果; demoted pending in 生成记录.
    expect(screen.getAllByText('正在生成')).toHaveLength(2)
    expect(screen.getByText('生成记录 (1)')).toBeTruthy()
    finishFirst(first)
    const historyTitle = await screen.findByText('生成记录 (1)')
    const historySection = historyTitle.closest('section')
    expect(historySection).toBeTruthy()
    if (historySection === null) return
    expect(within(historySection).getByRole('img').getAttribute('src')).toBe('data:image/png;base64,QQ==')
    expect(screen.getByText('正在生成')).toBeTruthy()
    finishSecond(second)
    const resultsSection = screen.getByText('生成结果').closest('section')
    expect(resultsSection).toBeTruthy()
    if (resultsSection === null) return
    await waitFor(() => {
      expect(within(resultsSection).getByRole('img').getAttribute('src')).toBe('data:image/png;base64,Qg==')
    })
    expect(screen.getByText('生成记录 (1)')).toBeTruthy()
  })

  it('opens a filled reference in the lightbox and closes from the dialog', async () => {
    characterDeskWindow.set(SESSION)
    render(<CharacterDesk {...{ ...desk, generate: vi.fn() }} />)
    await fillReferences()
    const opens = screen.getAllByRole('button', { name: '放大查看' })
    expect(opens.length).toBeGreaterThanOrEqual(3)
    fireEvent.click(opens[0]!)
    expect(screen.getByRole('dialog', { name: '原图预览' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭原图预览' }))
    expect(screen.queryByRole('dialog', { name: '原图预览' })).toBeNull()
  })

  it('does not generate when the prompt is empty', async () => {
    const generate = vi.fn()
    characterDeskWindow.set(SESSION)
    render(<CharacterDesk {...{ ...desk, generate }} />)
    await fillReferences()
    fireEvent.click(screen.getByRole('button', { name: '显示提示词' }))
    fireEvent.change(screen.getByRole('textbox', { name: '提示词' }), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '生成角色图 (3/3)' }))
    expect(generate).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toBe('请先填写提示词')
  })

  it('shows a plain notice when the image service rejects the API key', async () => {
    characterDeskWindow.set(SESSION)
    render(<CharacterDesk {...{
      ...desk,
      generate: async () => ({ ok: false as const, error: { code: 'character-desk-failed' as const, message: 'apikey error' } }),
    }} />)
    await fillReferences()
    fireEvent.click(screen.getByRole('button', { name: '生成角色图 (3/3)' }))
    expect((await screen.findByRole('status')).textContent).toBe('生图接口没有接受当前的 API Key，请检查工作台的生图配置')
  })
})
