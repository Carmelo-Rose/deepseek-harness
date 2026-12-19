// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Card } from '../src/client/Card.tsx'
import { zh } from '../src/client/locales.ts'
import type { View } from '../src/client/wire.ts'

const taskId = '10101010-1010-4010-8010-101010101010'
const templates: Record<string, string> = zh
const t = (key: string, values?: Record<string, string | number>) =>
  (templates[key] ?? key).replace(/\{(\w+)\}/g, (_part, name: string) => String(values?.[name] ?? `{${name}}`))
afterEach(cleanup)

const trimView: View = {
  id: taskId, sourceName: 'hat.mp4', source: 'source.mp4', script: '', mode: 'trim', stage: 'ready', error: '', jobId: null,
  currentVersion: 1, selectedVersion: 1,
  versions: [{ version: 1, createdAt: '2026-10-06', review: '切点在停顿上' }],
  beats: [], checks: [],
  trim: {
    duration: 82.3, transcriptionAvailable: true, retake: 'both',
    retakes: [{ earlier: [24, 28], later: [29, 33], similarity: 0.92, auto: true }],
    variants: [
      { id: 'later', label: '去停顿', keep: 'later', video: 'api/script-cut?asset=trim-video&variant=later', download: 'api/script-cut?asset=trim-video&variant=later&download', checkImage: 'api/script-cut?asset=trim-sheet&variant=later', segments: [[0, 24], [33, 58]], cuts: [{ from: 24, to: 29, reason: '重拍，留后一遍' }], length: 49, rendered: 50.4 },
      { id: 'earlier', label: '去停顿_留第一遍', keep: 'earlier', video: 'api/script-cut?asset=trim-video&variant=earlier', download: 'api/script-cut?asset=trim-video&variant=earlier&download', checkImage: 'api/script-cut?asset=trim-sheet&variant=earlier', segments: [[0, 24], [28, 58]], cuts: [{ from: 24, to: 28, reason: '重拍，留第一遍' }], length: 50, rendered: 50.9 },
    ],
  },
  media: { cut: 'api/script-cut?asset=trim-video&variant=later', voice: '', sample: '', source: 'api/script-cut?asset=source', reference: 'api/script-cut?asset=trim-video&variant=later&download', report: 'api/script-cut?asset=segments&download', edl: '' },
}

function mount(action: string, view: View | undefined, extra: { phase?: 'start' | 'result'; isError?: boolean; text?: string; mode?: 'pick' | 'trim' } = {}) {
  const openReview = vi.fn()
  const send = vi.fn().mockResolvedValue(undefined)
  const phase = extra.phase ?? 'result'
  let block
  if (phase === 'result') {
    block = {
      meta: { taskId, action, mode: extra.mode ?? 'trim' },
      isError: extra.isError === true,
      content: extra.text === undefined ? [] : [{ type: 'text', text: extra.text }],
    }
  } else {
    block = { argsRaw: JSON.stringify({ action, mode: extra.mode ?? 'trim', taskId }) }
  }
  const props = {
    phase,
    block,
    openReview, send, pollIntervalMs: 2000, t,
    read: vi.fn(() => view === undefined ? new Promise<View>(() => {}) : Promise.resolve(view)),
  } as Parameters<typeof Card>[0]
  const viewResult = render(<Card {...props} />)
  return { ...viewResult, openReview, send }
}

it('opens pick review from the tool card', () => {
  const { openReview } = mount('create', undefined, { mode: 'pick' })
  expect(screen.getByText('按文案挑动作')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '打开审片' }))
  expect(openReview).toHaveBeenCalledWith(taskId)
})

it('plays the delivered later take from a published trim and keeps the rest collapsed', async () => {
  const { openReview } = mount('publish', trimView)
  expect(await screen.findByText('原片 82.30 秒 → 成片 50.40 秒')).toBeTruthy()
  expect(document.querySelector('video')?.getAttribute('src')).toBe('api/script-cut?asset=trim-video&variant=later')
  expect(screen.getByRole('link', { name: '下载' }).getAttribute('href')).toBe('api/script-cut?asset=trim-video&variant=later&download')
  const details = document.querySelector('details')
  expect(details?.open).toBe(false)
  expect(openReview).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('详情'))
  expect(details?.open).toBe(true)
  expect(screen.getByText('切点在停顿上')).toBeTruthy()
  expect(screen.getByText('原片 24.00–29.00 秒，时长 5.00 秒')).toBeTruthy()
  expect(screen.getByText(/相似度 92%/)).toBeTruthy()
  expect(screen.getAllByRole('img', { name: '展示保留片段和剪除区间的切点图' })[0]?.getAttribute('src')).toBe('api/script-cut?asset=trim-sheet&variant=later')
  expect(screen.getByRole('combobox', { name: '版本' })).toBeTruthy()
  expect(screen.getByRole('link', { name: '下载此版本' }).getAttribute('href')).toBe('api/script-cut?asset=trim-video&variant=earlier&download')
  expect(document.querySelectorAll('video')[1]?.getAttribute('src')).toBe('api/script-cut?asset=trim-video&variant=earlier')
  expect(document.querySelectorAll('video')[0]?.getAttribute('src')).toBe('api/script-cut?asset=trim-video&variant=later')
})

it('shows trim progress without a second delivered card', async () => {
  const rendering = { ...trimView, stage: 'rendering' }
  const running = mount('trim', rendering)
  expect(await screen.findByText('剪接中')).toBeTruthy()
  expect(running.container.querySelector('video')).toBeNull()
  cleanup()
  const settled = mount('trim', trimView)
  await waitFor(() => { expect(settled.container.querySelector('[data-script-cut-progress]')).toBeNull() })
  expect(settled.container.querySelector('[data-script-cut-result]')).toBeNull()
  cleanup()
  const imported = mount('create', undefined)
  expect(imported.container.innerHTML).toBe('')
  expect(imported.openReview).not.toHaveBeenCalled()
})

it('shows one trim failure reason and retries with the trim request', async () => {
  const failed = { ...trimView, stage: 'failed', error: '转写失败\n下一行' }
  const { send } = mount('trim', failed)
  expect((await screen.findByRole('alert')).textContent).toBe('转写失败')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  await waitFor(() => { expect(send).toHaveBeenCalledWith(expect.stringContaining(`口播去停顿已下线。不要对 taskId=${taskId} 调用 trim`)) })
  cleanup()
  const errored = mount('trim', undefined, { isError: true, text: '任务目录不可写' })
  expect((await screen.findByRole('alert')).textContent).toBe('任务目录不可写')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  await waitFor(() => { expect(errored.send).toHaveBeenCalled() })
})

it('shows working progress before a trim result exists', () => {
  const { container } = mount('trim', undefined, { phase: 'start' })
  expect(screen.getByText('处理中')).toBeTruthy()
  expect(container.querySelector('video')).toBeNull()
})
