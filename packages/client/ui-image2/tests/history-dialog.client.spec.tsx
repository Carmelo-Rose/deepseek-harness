// @vitest-environment jsdom
/**
 * The generation-history dialog: search, the favorites filter, day grouping,
 * paging, per-image actions, and the two-step delete.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { Image2HistoryItem, Image2JobId } from '@deepseek-ai/dsh-image2-mode/types'
import { Image2HistoryDialog, type Image2HistoryVerbs } from '../src/client/Image2History.tsx'
import { IMAGE2_HISTORY_PAGE } from '../src/client/history-view.ts'
import { zh } from '../src/client/locales.ts'

const t = makeTranslate(zh)

afterEach(cleanup)

const image = (tag: string): ImageAttachmentRef => ({
  attachmentId: `sha256:${tag}` as ImageAttachmentRef['attachmentId'],
  mediaType: 'image/png',
  bytes: 3,
  width: 64,
  height: 64,
  name: `${tag}.png`,
})

const row = (over: Partial<Image2HistoryItem> & { jobId: Image2JobId }): Image2HistoryItem => ({
  createdAt: Date.now(),
  sessionId: 's1' as Image2HistoryItem['sessionId'],
  prompt: '一只猫',
  generationPrompt: '一只猫',
  model: { model: 'gpt-image-2.5', quality: 'standard' },
  aspectRatio: '1:1',
  variants: 1,
  snapshot: {
    slots: [{ index: 0, status: 'succeeded', attempt: 1, image: image('a') }],
    succeeded: 1,
    failed: 0,
    stopped: false,
    model: 'gpt-image-2.5',
  },
  references: [],
  favorite: false,
  ...over,
  jobId: over.jobId,
})

function verbsOf(over: Partial<Image2HistoryVerbs> = {}): Image2HistoryVerbs {
  return {
    listHistory: async () => [],
    setFavorite: vi.fn(async () => undefined),
    deleteJob: vi.fn(async () => undefined),
    attachImages: vi.fn(async () => undefined),
    loadImage: vi.fn(async () => 'blob:history'),
    saveTemplate: vi.fn(async () => undefined),
    ...over,
  }
}

function show(verbs: Image2HistoryVerbs, onRestore = vi.fn()) {
  render(
    <Image2HistoryDialog open onClose={vi.fn()} onRestore={onRestore} verbs={verbs} t={t} />,
  )
  return { onRestore }
}

describe('Image2HistoryDialog', () => {
  it('shows the run, its pictures, and what it ran with', async () => {
    show(verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId, variants: 2 })] }))
    await waitFor(() => { expect(screen.getByText('一只猫')).toBeTruthy() })
    expect(screen.getByText('今天')).toBeTruthy()
    expect(screen.getByText(/GPT Image 2\.5 · 标准 · 1:1 · 1 张/)).toBeTruthy()
    expect(screen.getByText('共 1 条')).toBeTruthy()
    await waitFor(() => { expect(screen.getByAltText('一只猫 1')).toBeTruthy() })
  })

  it('leads with a saved template name and unfolds the prompt on request', async () => {
    const prompt = '补'.repeat(41)
    show(verbsOf({
      listHistory: async () => [row({
        jobId: 'j-fold' as Image2JobId,
        prompt,
        generationPrompt: prompt,
        inspiration: { id: 'saved-1', origin: 'saved', name: '围巾折法' },
      })],
    }))
    await waitFor(() => { expect(screen.getByText('围巾折法')).toBeTruthy() })
    expect(screen.queryByText(prompt)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看完整提示词' }))
    expect(screen.getByText(prompt)).toBeTruthy()
    expect(screen.getByRole('button', { name: '收起完整提示词' })).toBeTruthy()
  })

  it('dates a day older than yesterday, and closes on its own control', async () => {
    const onClose = vi.fn()
    const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000
    render(
      <Image2HistoryDialog
        open
        onClose={onClose}
        onRestore={vi.fn()}
        verbs={verbsOf({
          listHistory: async () => [row({ jobId: 'j1' as Image2JobId, createdAt: threeDaysAgo })],
        })}
        t={t}
      />,
    )
    const day = new Date(threeDaysAgo)
    const date = `${String(day.getFullYear())}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    await waitFor(() => { expect(screen.getByText(date)).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('searches the prompt and filters to favorites', async () => {
    show(verbsOf({
      listHistory: async () => [
        row({ jobId: 'j1' as Image2JobId, prompt: '一只猫' }),
        row({ jobId: 'j2' as Image2JobId, prompt: '一条狗', favorite: true }),
      ],
    }))
    await waitFor(() => { expect(screen.getByText('一条狗')).toBeTruthy() })
    fireEvent.change(screen.getByLabelText('搜索提示词'), { target: { value: '猫' } })
    expect(screen.queryByText('一条狗')).toBeNull()
    fireEvent.change(screen.getByLabelText('搜索提示词'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /仅看收藏/ }))
    expect(screen.queryByText('一只猫')).toBeNull()
    expect(screen.getByText('一条狗')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('搜索提示词'), { target: { value: '没有这个' } })
    expect(screen.getByText('没有匹配的记录')).toBeTruthy()
  })

  it('pages a long history instead of rendering all of it', async () => {
    const many = Array.from({ length: IMAGE2_HISTORY_PAGE + 3 }, (_unused, index) =>
      row({ jobId: `j${String(index)}` as Image2JobId, prompt: `提示词 ${String(index)}` }))
    show(verbsOf({ listHistory: async () => many }))
    await waitFor(() => { expect(screen.getByText('提示词 0')).toBeTruthy() })
    expect(screen.queryByText(`提示词 ${String(IMAGE2_HISTORY_PAGE)}`)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '加载更多（还有 3 条）' }))
    expect(screen.getByText(`提示词 ${String(IMAGE2_HISTORY_PAGE)}`)).toBeTruthy()
  })

  it('asks before deleting a run and re-reads the history once it is gone', async () => {
    const deleteJob = vi.fn(async () => undefined)
    const listHistory = vi.fn(async () => [row({ jobId: 'j1' as Image2JobId })])
    show(verbsOf({ deleteJob, listHistory }))
    await waitFor(() => { expect(screen.getByText('一只猫')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(deleteJob).not.toHaveBeenCalled()
    expect(screen.getByText('删除这条记录？')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('删除这条记录？')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    await waitFor(() => { expect(deleteJob).toHaveBeenCalledWith('j1') })
    await waitFor(() => { expect(listHistory).toHaveBeenCalledTimes(2) })
  })

  it('drives favorite and reuse actions', async () => {
    const setFavorite = vi.fn(async () => undefined)
    const item = row({ jobId: 'j1' as Image2JobId })
    const { onRestore } = show(verbsOf({
      listHistory: async () => [item],
      setFavorite,
    }))
    await waitFor(() => { expect(screen.getByText('一只猫')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '收藏' }))
    await waitFor(() => { expect(setFavorite).toHaveBeenCalledWith('j1', true) })
    fireEvent.click(screen.getByRole('button', { name: '复用参数' }))
    expect(onRestore).toHaveBeenCalledWith(item)
  })

  it('saves one history row as an inspiration template', async () => {
    const saveTemplate = vi.fn(async () => undefined)
    show(verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId })], saveTemplate }))
    await waitFor(() => { expect(screen.getByText('一只猫')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '存为灵感模板' }))
    const name = await screen.findByLabelText('模板名称')
    expect((name as HTMLInputElement).value).toBe('一只猫')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(saveTemplate).toHaveBeenCalledWith({
        title: '一只猫',
        prompt: '一只猫',
        model: { model: 'gpt-image-2.5', quality: 'standard' },
        aspectRatio: '1:1',
        thumbnail: image('a'),
      })
    })
  })

  it('reports a history read that failed, and says so when there is nothing yet', async () => {
    show(verbsOf({ listHistory: async () => { throw new Error('history down') } }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('history down') })
    cleanup()
    show(verbsOf())
    await waitFor(() => { expect(screen.getByText('暂无历史')).toBeTruthy() })
    expect(screen.getByText('生成过的图会出现在这里')).toBeTruthy()
    expect(screen.queryByPlaceholderText('搜索提示词')).toBeNull()
    expect(screen.queryByRole('button', { name: '仅看收藏' })).toBeNull()
    expect(screen.getByRole('button', { name: '去生成第一张' })).toBeTruthy()
  })

  it('closes through the empty-state create action and calls the owner callback', async () => {
    const onCreateFirst = vi.fn()
    const onClose = vi.fn()
    render(
      <Image2HistoryDialog
        open
        onClose={onClose}
        onRestore={vi.fn()}
        onCreateFirst={onCreateFirst}
        verbs={verbsOf()}
        t={t}
      />,
    )
    await waitFor(() => { expect(screen.getByText('暂无历史')).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '去生成第一张' }))
    expect(onCreateFirst).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('walks the pictures of one run in the lightbox', async () => {
    const twoImages = row({ jobId: 'j1' as Image2JobId })
    const pair: Image2HistoryItem = {
      ...twoImages,
      snapshot: {
        ...twoImages.snapshot,
        slots: [
          { index: 0, status: 'succeeded', attempt: 1, image: image('a') },
          { index: 1, status: 'succeeded', attempt: 1, image: image('b') },
        ],
        succeeded: 2,
      },
    }
    show(verbsOf({ listHistory: async () => [pair] }))
    const thumbs = await screen.findAllByRole('button', { name: '查看原图：一只猫 1' })
    fireEvent.click(thumbs[0] as HTMLElement)
    await screen.findByRole('dialog', { name: '原图预览' })
    expect(screen.queryByRole('button', { name: '上一张' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '下一张' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '上一张' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '上一张' }))
    await waitFor(() => { expect(screen.queryByRole('button', { name: '上一张' })).toBeNull() })
    fireEvent.click(screen.getByRole('button', { name: '关闭原图预览' }))
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '原图预览' })).toBeNull() })
  })

  it('closes the picture it cannot read, leaving the history as it was', async () => {
    const loadImage = vi.fn(async (_ref: ImageAttachmentRef, variant: string) => {
      if (variant === 'original') throw new Error('read failed')
      return 'blob:history'
    })
    show(verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId })], loadImage }))
    fireEvent.click(await screen.findByRole('button', { name: '查看原图：一只猫 1' }))
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '原图预览' })).toBeNull() })
    expect(screen.getByText('一只猫')).toBeTruthy()
  })

  it('downloads one picture at full resolution', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const loadImage = vi.fn(async () => 'blob:full')
      show(verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId })], loadImage }))
      fireEvent.click(await screen.findByRole('button', { name: '下载：一只猫' }))
      await waitFor(() => { expect(click).toHaveBeenCalled() })
      const anchor = click.mock.instances[0] as HTMLAnchorElement
      expect(anchor.getAttribute('download')).toBe('a.png')
    } finally {
      click.mockRestore()
    }
  })

  it('downloads from the lightbox under the alt when the picture has no stored name', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const named = row({ jobId: 'j1' as Image2JobId })
      const item: Image2HistoryItem = {
        ...named,
        snapshot: {
          ...named.snapshot,
          slots: [{
            index: 0, status: 'succeeded', attempt: 1,
            image: {
              attachmentId: 'sha256:a' as ImageAttachmentRef['attachmentId'],
              mediaType: 'image/jpeg', bytes: 3, width: 64, height: 64,
            },
          }],
        },
      }
      show(verbsOf({ listHistory: async () => [item], loadImage: vi.fn(async () => 'blob:full') }))
      fireEvent.click(await screen.findByRole('button', { name: '查看原图：一只猫 1' }))
      const lightbox = await screen.findByRole('dialog', { name: '原图预览' })
      fireEvent.click(within(lightbox).getByRole('button', { name: '下载' }))
      await waitFor(() => { expect(click).toHaveBeenCalled() })
      const anchor = click.mock.instances[0] as HTMLAnchorElement
      expect(anchor.getAttribute('download')).toBe('一只猫 1.jpg')
      expect(anchor.getAttribute('href')).toBe('blob:full')
    } finally {
      click.mockRestore()
    }
  })

  it('leaves the history open when Escape closes the picture on top of it', async () => {
    const onClose = vi.fn()
    render(
      <Image2HistoryDialog
        open
        onClose={onClose}
        onRestore={vi.fn()}
        verbs={verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId })] })}
        t={t}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: '查看原图：一只猫 1' }))
    await screen.findByRole('dialog', { name: '原图预览' })
    // Both dialogs listen for Escape; only the picture may act on it.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('drops a picture that resolved after the dialog was gone', async () => {
    let settle: ((url: string) => void) | undefined
    const loadImage = vi.fn(async (_ref: ImageAttachmentRef, variant: string) => variant === 'original'
      ? new Promise<string>((resolve) => { settle = resolve })
      : 'blob:history')
    const { unmount } = render(
      <Image2HistoryDialog
        open
        onClose={vi.fn()}
        onRestore={vi.fn()}
        verbs={verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId })], loadImage })}
        t={t}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: '查看原图：一只猫 1' }))
    await waitFor(() => { expect(settle).toBeDefined() })
    unmount()
    settle?.('blob:too-late')
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '原图预览' })).toBeNull() })
  })

  it('opens one picture full size and keeps the history open behind it', async () => {
    show(verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId })] }))
    const thumb = await screen.findByRole('button', { name: '查看原图：一只猫 1' })
    fireEvent.click(thumb)
    const lightbox = await screen.findByRole('dialog', { name: '原图预览' })
    expect(within(lightbox).getByAltText('一只猫 1')).toBeTruthy()
    expect(screen.getByText('一只猫')).toBeTruthy()
  })

  it('reads another session\'s run through the dialog read scope, tiles and lightbox', async () => {
    const loadImage = vi.fn(async () => 'blob:scoped')
    show(verbsOf({
      listHistory: async () => [row({ jobId: 'j1' as Image2JobId, sessionId: 's-custom' as Image2HistoryItem['sessionId'] })],
      loadImage,
    }))
    await waitFor(() => {
      expect(loadImage).toHaveBeenCalledWith(image('a'), 'display')
    })
    fireEvent.click(screen.getByRole('button', { name: '查看原图：一只猫 1' }))
    await waitFor(() => {
      expect(loadImage).toHaveBeenCalledWith(image('a'), 'original')
    })
  })

  it('copies the prompt to clipboard on clicking copy', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    show(verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId, prompt: '猫咪提示词' })] }))
    await waitFor(() => { expect(screen.getByText('猫咪提示词')).toBeTruthy() })
    const copyButton = screen.getByRole('button', { name: '复制提示词' })
    fireEvent.click(copyButton)
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith('猫咪提示词') })
    expect(screen.getByText('已复制')).toBeTruthy()
  })

  it('shows an error state when thumbnail fails to load and retries on click', async () => {
    let shouldFail = true
    const loadImage = vi.fn(async (_ref: ImageAttachmentRef, variant: string) => {
      if (variant === 'display' && shouldFail) throw new Error('thumb failed')
      return 'blob:recovered'
    })
    show(verbsOf({ listHistory: async () => [row({ jobId: 'j1' as Image2JobId })], loadImage }))
    const retryButton = await screen.findByTitle('加载失败，点击重试')
    expect(retryButton).toBeTruthy()
    shouldFail = false
    fireEvent.click(retryButton)
    await waitFor(() => { expect(screen.getByAltText('一只猫 1')).toBeTruthy() })
  })
})
