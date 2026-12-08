// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolCallBlock, ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { GenerateVideoRow } from '../src/client/GenerateVideoRow.tsx'
import { isHatRemake, videoOf } from '../src/client/meta.ts'
import { zh } from '../src/client/locales.ts'
import { createVideoStore } from '../src/client/settings.ts'

afterEach(cleanup)

const t = makeTranslate(zh)

const ARGS = JSON.stringify({ prompt: '一只纸飞机穿过云层' })
const running: ToolCallBlock = {
  phase: 'start', callId: 'c1', name: 'generate_video', argsRaw: ARGS, args: PartialArguments.fromText(ARGS), turn: 1, step: 1, time: 1, subCalls: [],
}
const settled = (over: Partial<ToolResultNode> = {}): ToolResultNode => ({
  kind: 'tool-result', seq: 2, time: 2, callTime: 1, callId: 'c1', name: 'generate_video', args: PartialArguments.fromText(ARGS),
  call: { name: 'generate_video', argsRaw: ARGS }, content: [], isError: false,
  meta: {
    aspectRatio: 'landscape', resolution: '768p', duration: 5,
    files: [{ attachmentId: 'video-id', name: 'minimax-h3.mp4', bytes: 12 }],
  },
  subCalls: [],
  ...over,
})

function props(block: ToolCallBlock): Parameters<typeof GenerateVideoRow>[0] {
  return {
    toolName: 'generate_video', block, sessionId: SessionId('session/one'), t,
    inputActions: {
      captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
      insertText: () => false,
      insertQuote: () => false,
      setDraft: vi.fn(),
      persistDraft: vi.fn(),
      addAttachments: () => true,
      removeAttachment: vi.fn(),
      pruneAttachments: vi.fn(),
      submit: vi.fn(),
    },
    actions: createVideoStore().create().actions,
    activate: vi.fn(),
  }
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
    expect(screen.getByText('未记录模型 · 5 秒 · 768p · 16:9')).toBeTruthy()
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

  it('shows the review notice for hat previews and plays only the final file', () => {
    const hat = settled({
      call: { name: 'generate_video', argsRaw: JSON.stringify({ prompt: '', templateId: 'hat-reference-v1' }) },
      meta: {
        aspectRatio: 'portrait', resolution: '480p', duration: 10,
        remake: { templateId: 'hat-reference-v1', stage: 'review', audio: 'original', lipSync: 'unreviewed' },
        files: [
          { attachmentId: 'source-id', name: 'reference.mp4', bytes: 40 },
          { attachmentId: 'result-id', name: 'hat-reference-10s-480p.mp4', bytes: 50 },
        ],
      },
    })
    expect(isHatRemake(hat)).toBe(true)
    expect(videoOf(hat)?.file.attachmentId).toBe('result-id')

    const view = render(<GenerateVideoRow {...props(hat)} />)
    expect(screen.getByRole('note').textContent).toBe(zh['remake.notice'])
    expect(view.container.querySelector('video')?.getAttribute('src')).toContain('attachmentId=result-id')
    expect(screen.queryByRole('button', { name: zh.editAgain })).toBeNull()
  })

  it('keeps the hat review notice visible when the provider reports failure', () => {
    const failed = settled({
      isError: true,
      error: { name: 'VideoFailed', code: 'video-failed', reason: 'provider rejected the request' },
      meta: { remake: { templateId: 'hat-reference-v1' } },
    })
    render(<GenerateVideoRow {...props(failed)} />)
    expect(screen.getByRole('status').textContent).toBe('生成失败')
    expect(screen.getByRole('note').textContent).toBe(zh['remake.notice'])
    expect(screen.getByText('provider rejected the request')).toBeTruthy()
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

  it('restores the prompt and settings without starting another generation', () => {
    const seats = props(settled({ call: { name: 'generate_video', argsRaw: JSON.stringify({
      prompt: '纸飞机掠过云层', aspectRatio: 'portrait', resolution: '1080p', duration: 8,
    }) } }))
    const restore = vi.spyOn(seats.actions, 'restore')
    const setDraft = vi.fn()
    render(<GenerateVideoRow {...seats} inputActions={{ ...seats.inputActions, setDraft }} />)
    fireEvent.click(screen.getByRole('button', { name: '重新编辑' }))
    expect(setDraft).toHaveBeenCalledWith('纸飞机掠过云层')
    expect(restore).toHaveBeenCalledWith({ prompt: '纸飞机掠过云层', model: null, aspectRatio: '9:16', resolution: '1080p', duration: 8, inputMode: 'references', seed: undefined, promptSkill: true, startSeconds: 0, requireAudio: false })
    expect(seats.activate).toHaveBeenCalledOnce()
  })
})
