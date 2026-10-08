/** Creation draft intake through the existing composer chip and attachment callbacks. */
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Intake } from '../src/client/Intake.tsx'
import { zh } from '../src/client/locales.ts'

const templates: Record<string, string> = zh
const t = (key: string, values?: Record<string, string | number>) =>
  (templates[key] ?? key).replace(/\{(\w+)\}/g, (part, key: string) => String(values?.[key] ?? part))
afterEach(cleanup)

function mount(attached: boolean | number = false, result = 'filled') {
  const inputActions = { submit: vi.fn(), removeAttachment: vi.fn() }
  const prefill = vi.fn().mockReturnValue(result)
  const focusInput = vi.fn()
  const pickAttachments = vi.fn()
  const recent = vi.fn().mockResolvedValue([
    { id: 'recent-id', sourceName: 'hat.mp4', script: '旧文案', canReview: true, createdAt: '2026-10-06T08:05:00Z', sessionId: 'here', sessionTitle: '本会话' },
    { id: 'other-id', sourceName: 'hat.mp4', script: '另一版文案', canReview: false, createdAt: '2026-10-05T08:05:00Z', sessionId: 'there', sessionTitle: '加大版帽子试戴' },
  ])
  const openReview = vi.fn()
  const props = {
    inputActions, prefill, focusInput, pickAttachments, recent, openReview, setFocus: vi.fn(),
    useToolFocus: () => null,
    useInput: () => typeof attached === 'number' ? Array.from({ length: attached }, (_, i) => `video-${i}`) : attached ? ['video-id'] : [], t,
  }
  render(<Intake {...props as Parameters<typeof Intake>[0]} />)
  fireEvent.click(screen.getByText('按文案剪辑'))
  return { inputActions, prefill, focusInput, pickAttachments, openReview }
}

it('fills a creation request and retains its attachment without submitting', async () => {
  const { prefill, inputActions, focusInput } = mount(true)
  fireEvent.change(screen.getByLabelText<HTMLTextAreaElement>('文案'), { target: { value: '帽身加深' } })
  fireEvent.change(screen.getByLabelText('商品角色（可选）'), { target: { value: '黑色帽子' } })
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  expect(prefill).toHaveBeenCalledWith(expect.stringContaining('文案：帽身加深'), true)
  expect(prefill.mock.calls[0]?.[0]).toContain('商品角色：黑色帽子')
  expect(inputActions.submit).not.toHaveBeenCalled()
  expect(inputActions.removeAttachment).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => { expect(focusInput).toHaveBeenCalledOnce() })
})

it('fills a recent source identifier without requesting another upload', async () => {
  const { prefill, pickAttachments } = mount()
  await screen.findByRole('option', { name: /· 本会话 · hat\.mp4 · 旧文案$/u })
  fireEvent.change(screen.getByLabelText<HTMLSelectElement>('最近素材'), { target: { value: 'recent-id' } })
  expect(screen.getByText('已选择视频')).toBeTruthy()
  expect((screen.getByRole<HTMLButtonElement>('button', { name: '选择新视频' })).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText<HTMLTextAreaElement>('文案'), { target: { value: '新文案' } })
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  expect(prefill).toHaveBeenCalledWith(expect.stringContaining('recentTask=recent-id'), false)
  expect(pickAttachments).not.toHaveBeenCalled()
})

it('tells repeated imports apart by creation time and session and reopens only its own reviews', async () => {
  const { openReview } = mount()
  await screen.findByRole('option', { name: /另一版文案$/u })
  const [, own, foreign] = screen.getAllByRole<HTMLOptionElement>('option')
  expect(own!.textContent).toMatch(/\d{2}:\d{2} · 本会话 · hat\.mp4 · 旧文案$/u)
  expect(foreign!.textContent).toMatch(/\d{2}:\d{2} · 加大版帽子试戴 · hat\.mp4 · 另一版文案$/u)
  fireEvent.change(screen.getByLabelText<HTMLSelectElement>('最近素材'), { target: { value: 'other-id' } })
  expect(screen.queryByRole('button', { name: '打开审片' })).toBeNull()
  expect(screen.getByRole('note').textContent).toBe('这个素材的审片属于「加大版帽子试戴」，请在那个会话里打开')
  fireEvent.change(screen.getByLabelText<HTMLSelectElement>('最近素材'), { target: { value: 'recent-id' } })
  expect(screen.queryByRole('note')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '打开审片' }))
  expect(openReview).toHaveBeenCalledWith('recent-id')
})

it('retains form fields when existing input prevents filling and permits retry', () => {
  const { prefill, focusInput } = mount(true, 'occupied')
  fireEvent.change(screen.getByLabelText<HTMLTextAreaElement>('文案'), { target: { value: '保留文案' } })
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  expect(screen.getByRole('alert').textContent).toContain('请先处理')
  expect((screen.getByLabelText<HTMLTextAreaElement>('文案')).value).toBe('保留文案')
  expect(focusInput).not.toHaveBeenCalled()
  prefill.mockReturnValue('filled')
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('prevents mixing recent sources and attachments and requires a script', () => {
  mount(true)
  expect((screen.getByLabelText<HTMLSelectElement>('最近素材')).disabled).toBe(true)
  expect((screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' })).disabled).toBe(true)
})

it('removes a video only when explicitly requested', () => {
  const { inputActions } = mount(true)
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '移除视频' }))
  expect(inputActions.removeAttachment).toHaveBeenCalledWith('video-id')
})
it('lets the operator remove an accidental multi-file selection before choosing one video', () => {
  const { inputActions, prefill } = mount(2)
  fireEvent.change(screen.getByLabelText<HTMLTextAreaElement>('文案'), { target: { value: '试戴帽子' } })
  expect(screen.getByText('请只保留一条视频')).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '移除视频' }))
  expect(inputActions.removeAttachment).toHaveBeenCalledTimes(2)
  expect(prefill).not.toHaveBeenCalled()
})
