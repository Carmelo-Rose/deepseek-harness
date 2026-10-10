// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Review } from '../src/client/Review.tsx'
import { zh } from '../src/client/locales.ts'
import { viewSchema, type View } from '../src/client/wire.ts'

const id = '10101010-1010-4010-8010-101010101010'
const templates: Record<string, string> = zh
const t = (key: string, values?: Record<string, string | number>) =>
  (templates[key] ?? key).replace(/\{(\w+)\}/g, (part, key: string) => String(values?.[key] ?? part))
const view: View = {
  id, sourceName: 'hat.mp4', source: 'source.mp4', script: '帽身加深，', mode: 'pick', trim: null, stage: 'ready', error: '', jobId: null, currentVersion: 1, selectedVersion: 1,
  versions: [{ version: 1, createdAt: '2026-10-06', review: '已看图\n#7 不修：往后挪会切掉下拉动作' }, { version: 2, createdAt: '2026-10-06', review: '旧版' }],
  beats: [{
    id: 7, text: '帽身加深，', src: [80.3, 81.95], out: [14.6, 16.2], vo: [14.6, 16.2], core: [80.4, 81.5], speed: 1, action: '扶帽→下拉→放手', reason: '前后高度变化', support: '示意', gap: '不能证明帽身本身更深', alt: [[76.8, 78.2, '高度差不明显']],
    sync: [{ word: '加深', delta: 0.9, must: true }, { word: '帽身', delta: -0.5, must: false }],
  }],
  checks: [{ level: 'PASS', check: '核心完整', detail: '' }],
  media: { cut: 'api/script-cut?asset=reference', voice: 'api/script-cut?asset=voice', sample: 'api/script-cut?asset=sample&download', source: 'api/script-cut?asset=source', reference: 'api/script-cut?asset=reference&download', report: 'api/script-cut?asset=report&download', edl: 'api/script-cut?asset=edl&download' },
}
afterEach(() => { cleanup(); vi.restoreAllMocks() })
function mount(send = vi.fn().mockResolvedValue(undefined), prefill = vi.fn().mockReturnValue('filled'), initial = view) {
  const read = vi.fn().mockImplementation(async (_id: string, version?: number) =>
    ({ ...initial, selectedVersion: version ?? initial.currentVersion }))
  const focusInput = vi.fn()
  const props = { read, send, prefill, focusInput, t, pollIntervalMs: 2000, useTabInfo: () => ({ tab: { navigation: { address: `dsh-resource://script-cut/${id}` } } }) }
  render(<Review {...props as Parameters<typeof Review>[0]} />)
  return { read, send, prefill, focusInput }
}
it('plays sentence and source intervals, pauses at the end, and keeps gaps visible', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  mount()
  await screen.findByText('帽身加深，', { exact: false })
  const videos = document.querySelectorAll('video')
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '播放这句' }))
  expect(videos[0]?.currentTime).toBe(14.6)
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '动作核心' }))
  expect(videos[1]?.currentTime).toBe(80.4)
  videos[1]!.currentTime = 81.6
  fireEvent.timeUpdate(videos[1]!)
  expect(pause).toHaveBeenCalled()
  expect(videos[1]?.currentTime).toBeCloseTo(81.499, 3)
  expect(screen.getByText('不能证明帽身本身更深')).toBeTruthy()
})
it('marks keyword timing offsets on the sentence and shows the selected version review notes', async () => {
  mount()
  const late = await screen.findByText('「加深」画面比配音晚 0.90 秒', { exact: false })
  expect(late.closest('li')?.dataset['must']).toBe('true')
  expect(late.closest('li')?.textContent).toContain('对不上口')
  const early = screen.getByText('「帽身」画面比配音早 0.50 秒', { exact: false })
  expect(early.closest('li')?.dataset['must']).toBe('false')
  expect(early.closest('li')?.textContent).not.toContain('对不上口')
  expect(screen.getByText('#7 不修：往后挪会切掉下拉动作', { exact: false })).toBeTruthy()
})
it('plays the delivered cut with the review voice and captions, each switchable', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  mount()
  await screen.findByText('帽身加深，', { exact: false })
  const video = document.querySelector('video')!
  const audio = document.querySelector('audio')!
  expect(video.getAttribute('src')).toBe('api/script-cut?asset=reference')
  expect(audio.getAttribute('src')).toBe('api/script-cut?asset=voice')
  video.currentTime = 15
  fireEvent.play(video)
  expect(audio.currentTime).toBe(15)
  expect(play.mock.contexts).toContain(audio)
  fireEvent.timeUpdate(video)
  expect(document.querySelector('[class*="caption"]')?.textContent).toBe('帽身加深，')
  fireEvent.pause(video)
  expect(pause.mock.contexts).toContain(audio)
  fireEvent.click(screen.getByRole('button', { name: '配音' }))
  expect(audio.muted).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '字幕' }))
  expect(document.querySelector('[class*="caption"]')).toBeNull()
  video.currentTime = 17
  fireEvent.click(screen.getByRole('button', { name: '字幕' }))
  fireEvent.timeUpdate(video)
  expect(document.querySelector('[class*="caption"]')).toBeNull()
})
it('fills the seventh sentence request with its task and base version without sending', async () => {
  const { send, prefill, focusInput } = mount()
  fireEvent.click(await screen.findByRole<HTMLButtonElement>('button', { name: '修改这句' }))
  fireEvent.change(screen.getByLabelText<HTMLTextAreaElement>('补充修改要求（可选）'), { target: { value: '下拉动作更明显一些' } })
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  expect(prefill).toHaveBeenCalledWith(expect.stringContaining(`taskId=${id}，baseVersion=1，beatId=7`))
  expect(prefill.mock.calls[0]?.[0]).toContain('下拉动作更明显一些')
  expect(send).not.toHaveBeenCalled()
  expect(focusInput).toHaveBeenCalledOnce()
})
it('retains both players and the editable requirement when the composer is occupied', async () => {
  mount(undefined, vi.fn().mockReturnValue('occupied'))
  fireEvent.click(await screen.findByRole<HTMLButtonElement>('button', { name: '修改这句' }))
  fireEvent.change(screen.getByLabelText<HTMLTextAreaElement>('补充修改要求（可选）'), { target: { value: '重新选段' } })
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  await screen.findByRole('alert')
  expect(document.querySelectorAll('video')).toHaveLength(2)
  expect((screen.getByLabelText<HTMLTextAreaElement>('补充修改要求（可选）')).value).toBe('重新选段')
})
it.each(['换个动作', '更贴合文案', '延长片段', '缩短片段'])('fills %s without requiring handwritten text', async (label) => {
  const { prefill, send } = mount()
  fireEvent.click(await screen.findByRole<HTMLButtonElement>('button', { name: '修改这句' }))
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: label }))
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  expect(prefill).toHaveBeenCalledOnce()
  expect(prefill.mock.calls[0]?.[0]).toContain('只改这句')
  expect(send).not.toHaveBeenCalled()
})
it('fills a candidate interval and replaces that selection when a common action is chosen', async () => {
  const prefill = vi.fn().mockReturnValue('occupied')
  mount(undefined, prefill)
  fireEvent.click(await screen.findByRole<HTMLButtonElement>('button', { name: '用这个片段' }))
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  expect(prefill.mock.calls[0]?.[0]).toContain('76.8–78.2 秒')
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '换个动作' }))
  expect(screen.queryByText('已选择原片 76.8–78.2 秒')).toBeNull()
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '填入输入框' }))
  expect(prefill.mock.calls[1]?.[0]).toContain('换一个动作')
  expect(prefill.mock.calls[1]?.[0]).not.toContain('76.8')
})
it('disables sentence changes during processing and clears edits when the displayed version changes', async () => {
  const { read } = mount(undefined, undefined, { ...view, stage: 'rendering' })
  const modify = await screen.findByRole<HTMLButtonElement>('button', { name: '修改这句' })
  expect((modify).disabled).toBe(true)
  expect((screen.getByRole<HTMLButtonElement>('button', { name: '用这个片段' })).disabled).toBe(true)
  read.mockResolvedValue({ ...view, selectedVersion: 2 })
  fireEvent.change(screen.getByLabelText('版本'), { target: { value: '2' } })
  await screen.findByRole<HTMLButtonElement>('button', { name: '恢复这个版本' })
  expect((screen.getByRole<HTMLButtonElement>('button', { name: '修改这句' })).disabled).toBe(true)
})
it('clears an unsent edit when an earlier version is opened', async () => {
  mount()
  fireEvent.click(await screen.findByRole<HTMLButtonElement>('button', { name: '修改这句' }))
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '延长片段' }))
  fireEvent.change(screen.getByLabelText('版本'), { target: { value: '2' } })
  await waitFor(() => { expect(screen.queryByLabelText('补充修改要求（可选）')).toBeNull() })
})
it('compares an earlier version without sending a mutation and fences a restoration request', async () => {
  const { send, read } = mount()
  await screen.findByRole<HTMLButtonElement>('button', { name: '修改这句' })
  fireEvent.change(screen.getByLabelText('版本'), { target: { value: '2' } })
  await screen.findByRole<HTMLButtonElement>('button', { name: '恢复这个版本' })
  expect(read).toHaveBeenCalledWith(id, 2)
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '恢复这个版本' }))
  await waitFor(() =>{  expect(send).toHaveBeenCalledWith(expect.stringContaining('baseVersion=1，version=2'), false, undefined) })
})
it('rejects malformed intervals and unrelated media navigation on the wire', () => {
  expect(viewSchema.safeParse({ ...view, media: { ...view.media, source: 'https://other.example/video.mp4' } }).success).toBe(false)
  expect(viewSchema.safeParse({ ...view, beats: [{ ...view.beats[0], src: [80.3] }] }).success).toBe(false)
  expect(viewSchema.safeParse({ ...view, beats: [{ ...view.beats[0], src: [82, 81] }] }).success).toBe(false)
})

const trimView: View = {
  ...view, mode: 'trim', trim: {
    duration: 82.3, transcriptionAvailable: true, retake: 'both',
    retakes: [{ earlier: [24, 28], later: [29, 33], similarity: 0.92, auto: true }],
    variants: [
      { id: '去停顿', label: '去停顿', keep: 'later', video: 'api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF', download: 'api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF&download', checkImage: 'api/script-cut?asset=trim-sheet&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF', segments: [[0, 24], [33, 58]], cuts: [{ from: 24, to: 29, reason: '重拍，留后一遍' }, { from: 58, to: 62, reason: '停顿' }], length: 49, rendered: 50.4 },
      { id: '去停顿_留第一遍', label: '去停顿_留第一遍', keep: 'earlier', video: 'api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF_%E7%95%99%E7%AC%AC%E4%B8%80%E9%81%8D', download: 'api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF_%E7%95%99%E7%AC%AC%E4%B8%80%E9%81%8D&download', checkImage: 'api/script-cut?asset=trim-sheet&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF_%E7%95%99%E7%AC%AC%E4%B8%80%E9%81%8D', segments: [[0, 24], [28, 58]], cuts: [{ from: 24, to: 28, reason: '重拍，留第一遍' }], length: 50, rendered: 50.9 },
    ],
  }, beats: [],
  media: { cut: 'api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF', voice: '', sample: '', source: 'api/script-cut?asset=source', reference: 'api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF&download', report: 'api/script-cut?asset=segments&download', edl: '' },
}

it('plays the published main trim video and keeps variants and cut details collapsed', async () => {
  mount(undefined, undefined, trimView)
  await screen.findByText('原声成片 · 去停顿')
  const video = document.querySelector<HTMLVideoElement>('video')!
  expect(video.getAttribute('src')).toBe('api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF')
  expect(document.querySelector('audio')).toBeNull()
  expect(screen.getByText('原片 82.30 秒 → 成片 50.40 秒').closest('details')?.open).toBe(false)
  fireEvent.click(screen.getByText('更多信息'))
  expect(screen.getByText('原片 82.30 秒 → 成片 50.40 秒')).toBeTruthy()
  expect(screen.getByText('原片 24.00–29.00 秒，时长 5.00 秒')).toBeTruthy()
  expect(screen.getByText('重拍，保留后一遍')).toBeTruthy()
  expect(screen.getByText('原片 58.00–62.00 秒，时长 4.00 秒')).toBeTruthy()
  expect(screen.getByText('长停顿')).toBeTruthy()
  expect(screen.getByText(/相似度 92%/)).toBeTruthy()
  expect(screen.getByRole('img', { name: '展示保留片段和剪除区间的切点图' }).getAttribute('src')).toBe('api/script-cut?asset=trim-sheet&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF')
  expect(screen.getByRole('link', { name: '下载视频' }).getAttribute('href')).toBe('api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF&download')
  expect(screen.queryByRole('button', { name: '修改这句' })).toBeNull()
  fireEvent.click(screen.getByRole<HTMLButtonElement>('button', { name: '保留第一遍' }))
  await waitFor(() => { expect(document.querySelector('video')?.getAttribute('src')).toBe('api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF_%E7%95%99%E7%AC%AC%E4%B8%80%E9%81%8D') })
})

it('keeps a single trim result simple when no retake variant exists', async () => {
  const single = { ...trimView, trim: { ...trimView.trim!, retakes: [], variants: [{ ...trimView.trim!.variants[0]!, keep: 'off' as const, cuts: [], checkImage: '' }] } }
  mount(undefined, undefined, single)
  await screen.findByText('原声成片 · 去停顿')
  expect(screen.queryByRole('group', { name: '重拍版本' })).toBeNull()
  fireEvent.click(screen.getByText('更多信息'))
  expect(screen.getByText('未检测到重拍')).toBeTruthy()
  expect(screen.getByText('没有剪除区间')).toBeTruthy()
  expect(screen.queryByRole('img')).toBeNull()
})

it('does not imply a take was removed for a partial retake match', async () => {
  const partial = { ...trimView, trim: {
    ...trimView.trim!, retakes: [{ ...trimView.trim!.retakes[0]!, auto: false }],
    variants: [{ ...trimView.trim!.variants[0]!, cuts: [], checkImage: '' }],
  } }
  mount(undefined, undefined, partial)
  expect(await screen.findByText('原声成片 · 去停顿')).toBeTruthy()
  fireEvent.click(screen.getByText('更多信息'))
  expect(screen.getByText(/未自动删除，请播放确认/)).toBeTruthy()
})

it('shows the actual trim failure reason immediately', async () => {
  const failed = { ...trimView, stage: 'failed', error: 'ffmpeg 无法读取输出文件' }
  mount(undefined, undefined, failed)
  expect(await screen.findByText('ffmpeg 无法读取输出文件')).toBeTruthy()
})

it('selects the main trim variant by its identifier even when it is not first', async () => {
  const reversed = { ...trimView, trim: { ...trimView.trim!, variants: [...trimView.trim!.variants].reverse() } }
  mount(undefined, undefined, reversed)
  const video = await screen.findByText('原声成片 · 去停顿')
  expect(video.parentElement?.querySelector('video')?.getAttribute('src')).toBe('api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF')
})

it('validates trim result intervals and local media routes', () => {
  expect(viewSchema.safeParse(trimView).success).toBe(true)
  expect(viewSchema.safeParse({ ...trimView, trim: { ...trimView.trim, variants: [{ ...trimView.trim!.variants[0]!, video: 'https://other.example/video.mp4' }] } }).success).toBe(false)
  expect(viewSchema.safeParse({ ...trimView, trim: { ...trimView.trim, variants: [{ ...trimView.trim!.variants[0]!, cuts: [{ from: 29, to: 24, reason: 'bad' }] }] } }).success).toBe(false)
  expect(viewSchema.safeParse({ ...trimView, trim: { ...trimView.trim, variants: [{ ...trimView.trim!.variants[0]!, id: 'not-main' }] } }).success).toBe(false)
})

it('accepts an unpublished trim task without media routes and keeps pick routes required', () => {
  const pending = { ...trimView, currentVersion: 0, selectedVersion: 0, trim: null, media: { ...trimView.media, cut: '', reference: '' } }
  expect(viewSchema.safeParse(pending).success).toBe(true)
  expect(viewSchema.safeParse({ ...pending, mode: 'pick' }).success).toBe(false)
})

it('retries a failed trim using trim-specific review instructions', async () => {
  const { send } = mount(undefined, undefined, { ...trimView, stage: 'failed' })
  fireEvent.click(await screen.findByRole<HTMLButtonElement>('button', { name: '重试' }))
  await waitFor(() => { expect(send).toHaveBeenCalledWith(expect.stringContaining('重试口播去停顿任务'), false, undefined) })
  expect(send.mock.calls[0]?.[0]).toContain('按原参数再次 trim')
  expect(send.mock.calls[0]?.[0]).toContain('inspect 查看切点图')
})
