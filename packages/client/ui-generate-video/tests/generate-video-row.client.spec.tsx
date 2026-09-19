// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { GenerateVideoRow } from '../src/client/GenerateVideoRow.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof zh, values?: Record<string, string | number>) => {
  let text = zh[key]
  for (const [name, value] of Object.entries(values ?? {})) text = text.replace(`{${name}}`, String(value))
  return text
}

const ARGS = JSON.stringify({ prompt: '一只纸飞机穿过云层' })
const running = { callId: 'c1', name: 'generate_video', argsRaw: ARGS, turn: 1, step: 1, time: 1, callView: null, subCalls: [] }
const settled = (over: Partial<ToolResultNode> = {}): ToolResultNode => ({
  kind: 'tool-result', seq: 2, time: 2, callTime: 1, callId: 'c1',
  call: { name: 'generate_video', argsRaw: ARGS }, content: [], isError: false,
  meta: {
    aspectRatio: 'landscape', resolution: '768p', duration: 5,
    files: [{ attachmentId: 'video-id', name: 'minimax-h3.mp4', bytes: 12 }],
  },
  subCalls: [],
  ...over,
})

function props(block: unknown): Parameters<typeof GenerateVideoRow>[0] {
  return {
    callId: 'c1', toolName: 'generate_video', block, sessionId: 'session/one', t,
    openFile: vi.fn(), loadImage: vi.fn(),
  } as unknown as Parameters<typeof GenerateVideoRow>[0]
}

describe('GenerateVideoRow', () => {
  it('sets honest wait expectations while generation is running', () => {
    const view = render(<GenerateVideoRow {...props(running)} />)
    expect(screen.getByRole('status').textContent).toBe('生成中')
    expect(screen.getByText(zh.waiting)).toBeTruthy()
    expect(view.container.querySelector('video')).toBeNull()
  })

  it('renders a durable native player, run metadata, and download action', () => {
    const view = render(<GenerateVideoRow {...props(settled())} />)
    const video = view.container.querySelector('video')
    const source = '/api/session-attachment?sessionId=session%2Fone&attachmentId=video-id'
    expect(video?.getAttribute('src')).toBe(source)
    expect(video?.hasAttribute('controls')).toBe(true)
    expect(screen.getByText('5 秒 · 768p · 横屏')).toBeTruthy()
    const download = screen.getByRole('link', { name: '下载 MP4' })
    expect(download.getAttribute('href')).toBe(source)
    expect(download.getAttribute('download')).toBe('minimax-h3.mp4')
  })

  it('keeps download available when browser playback fails', () => {
    const view = render(<GenerateVideoRow {...props(settled())} />)
    fireEvent.error(view.container.querySelector('video') as HTMLVideoElement)
    expect(screen.getByText(zh.playbackError)).toBeTruthy()
    expect(screen.getByRole('link', { name: '下载 MP4' })).toBeTruthy()
  })

  it('distinguishes interrupted and failed calls', () => {
    const stopped = render(<GenerateVideoRow {...props(settled({
      isError: true,
      error: { name: 'Interrupted', code: 'interrupted' },
      meta: undefined,
    }))} />)
    expect(screen.getByRole('status').textContent).toBe('已停止')
    stopped.unmount()
    render(<GenerateVideoRow {...props(settled({ isError: true, meta: undefined }))} />)
    expect(screen.getByRole('status').textContent).toBe('生成失败')
  })
})
