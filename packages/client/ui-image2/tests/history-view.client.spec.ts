/** Searching, grouping, and reading the images of the generation history. */
import { describe, expect, it } from 'vitest'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Image2HistoryItem, Image2JobId } from '@deepseek-ai/dsh-image2-mode/types'
import {
  filterImage2History, groupImage2History, image2HistoryImages,
} from '../src/client/history-view.ts'

const image = (tag: string): ImageAttachmentRef => ({
  attachmentId: `sha256:${tag}` as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 64,
  height: 64,
})

const row = (over: Partial<Image2HistoryItem> & { jobId: Image2JobId }): Image2HistoryItem => ({
  createdAt: 0,
  sessionId: 's1' as Image2HistoryItem['sessionId'],
  prompt: '一只猫',
  generationPrompt: '一只猫',
  model: { model: 'gpt-image-2.5', quality: 'standard' },
  aspectRatio: '1:1',
  variants: 1,
  snapshot: { slots: [], succeeded: 0, failed: 0, stopped: false, model: 'gpt-image-2.5' },
  references: [],
  favorite: false,
  ...over,
  jobId: over.jobId,
})

describe('image2HistoryImages', () => {
  it('reads the committed images in slot order and skips the slots that made none', () => {
    const item = row({
      jobId: 'j1' as Image2JobId,
      snapshot: {
        slots: [
          { index: 0, status: 'succeeded', attempt: 1, image: image('a') },
          { index: 1, status: 'failed', attempt: 3, error: 'vendor said no' },
          { index: 2, status: 'succeeded', attempt: 1, image: image('c') },
        ],
        succeeded: 2,
        failed: 1,
        stopped: false,
        model: 'gpt-image-2.5',
      },
    })
    expect(image2HistoryImages(item).map(ref => ref.attachmentId))
      .toEqual(['sha256:a', 'sha256:c'])
  })
})

describe('filterImage2History', () => {
  const items = [
    row({ jobId: 'j1' as Image2JobId, prompt: '一只猫在窗台', favorite: true }),
    row({ jobId: 'j2' as Image2JobId, prompt: 'A dog on the BEACH' }),
  ]

  it('matches the prompt the reader wrote, case-insensitively', () => {
    expect(filterImage2History(items, { query: '猫', favoritesOnly: false }).map(item => item.jobId))
      .toEqual(['j1'])
    expect(filterImage2History(items, { query: 'beach', favoritesOnly: false }).map(item => item.jobId))
      .toEqual(['j2'])
  })

  it('never matches the compiled prompt, which carries numbering the reader never typed', () => {
    const compiled = [row({ jobId: 'j3' as Image2JobId, prompt: '合成', generationPrompt: '合成 参考图1（猫）' })]
    expect(filterImage2History(compiled, { query: '参考图1', favoritesOnly: false })).toEqual([])
  })

  it('keeps only favorites when asked, and everything for a blank query', () => {
    expect(filterImage2History(items, { query: '  ', favoritesOnly: false })).toHaveLength(2)
    expect(filterImage2History(items, { query: '', favoritesOnly: true }).map(item => item.jobId))
      .toEqual(['j1'])
  })
})

describe('groupImage2History', () => {
  it('names today and yesterday, and dates every older day', () => {
    const now = new Date(2026, 8, 14, 12, 0, 0).getTime()
    const day = 24 * 60 * 60 * 1000
    const groups = groupImage2History([
      row({ jobId: 'j1' as Image2JobId, createdAt: now }),
      row({ jobId: 'j2' as Image2JobId, createdAt: now - 60 * 1000 }),
      row({ jobId: 'j3' as Image2JobId, createdAt: now - day }),
      row({ jobId: 'j4' as Image2JobId, createdAt: now - 3 * day }),
    ], now)
    expect(groups.map(group => group.day)).toEqual(['today', 'yesterday', 'older'])
    expect(groups[0]?.items.map(item => item.jobId)).toEqual(['j1', 'j2'])
    expect(groups[0]?.date).toBe('2026-09-14')
    expect(groups[2]?.date).toBe('2026-09-11')
  })

  it('groups nothing into nothing', () => {
    expect(groupImage2History([], Date.now())).toEqual([])
  })
})
