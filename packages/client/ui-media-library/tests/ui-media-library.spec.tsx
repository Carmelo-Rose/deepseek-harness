// @vitest-environment jsdom
import { act, cleanup, render, screen, fireEvent } from '@testing-library/react'
import { useCallback, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment'
import {
  PERSONAL_SOURCE_ID,
  type MediaAssetId,
  type MediaAssetRecord,
} from '@deepseek-ai/dsh-media-library/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  AssetCard,
  MediaLibraryPage,
  MediaLibraryTab,
  MediaPickerModal,
  MediaLibraryToast,
  createLibraryMentionSource,
  createVideoSubjectSource,
  MEDIA_LIBRARY_MENTION_SOURCE,
  MEDIA_LIBRARY_VIDEO_SUBJECT_SOURCE,
  mediaLibraryLocales,
  type MediaLibraryMessageKey,
} from '../src/client/index.ts'

const t = (key: MediaLibraryMessageKey): string => mediaLibraryLocales.zh[key]

const sampleImage: MediaAssetRecord = {
  id: 'asset-1' as MediaAssetId,
  sourceId: PERSONAL_SOURCE_ID,
  scope: 'tenant',
  kind: 'image',
  role: 'product',
  origin: 'manual-upload',
  name: 'autumn-hat.png',
  mediaType: 'image/png',
  bytes: 2048,
  width: 800,
  height: 600,
  contentKey: 'img:sha256-1',
  version: 'sha256-1',
  storage: {
    kind: 'image-attachment',
    ref: {
      attachmentId: 'sha256-1' as AttachmentId,
      mediaType: 'image/png',
      bytes: 2048,
      width: 800,
      height: 600,
      name: 'autumn-hat.png',
    },
  },
  favorite: false,
  pinnedSubject: true,
  tags: ['hat'],
  collectionIds: [],
  createdAt: 1000,
  updatedAt: 1000,
}

const sampleVideo: MediaAssetRecord = {
  ...sampleImage,
  id: 'video-1' as MediaAssetId,
  kind: 'video',
  role: 'footage',
  origin: 'video-output',
  name: 'generated-video.mp4',
  mediaType: 'video/mp4',
  durationSeconds: 4,
  storage: {
    kind: 'file-attachment',
    ref: {
      attachmentId: 'video-1' as AttachmentId,
      bytes: 4096,
      name: 'generated-video.mp4',
    },
    mediaType: 'video/mp4',
  },
}

describe('@deepseek-ai/dsh-client-ui-media-library', () => {
  afterEach(cleanup)

  it('renders AssetCard in remake mode with favorite toggle and slot buttons', () => {
    const onUse = vi.fn()
    const onFav = vi.fn()
    let asset: MediaAssetRecord = { ...sampleImage, favorite: false, pinnedSubject: false }
    const renderCard = (): React.ReactElement => (
      <AssetCard
        asset={asset}
        fit="contain"
        remakeMode="both"
        t={t}
        onUse={onUse}
        onToggleFavorite={onFav}
      />
    )
    const view = render(renderCard())
    expect(screen.getByText('autumn-hat.png')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '设为常用' }))
    expect(onFav).toHaveBeenCalledWith(asset)
    asset = { ...asset, favorite: true }
    view.rerender(renderCard())
    expect(screen.getByRole('button', { name: '取消常用' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消常用' }))
    expect(onFav).toHaveBeenNthCalledWith(2, asset)
    asset = { ...asset, favorite: false }
    view.rerender(renderCard())
    expect(screen.getByRole('button', { name: '设为常用' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '人像' }))
    expect(onUse).toHaveBeenCalledWith(asset, 'person')
  })

  it('reuses the static video poster in multi-select without mounting idle video thumbnails', async () => {
    const fetchThumb = vi.fn(async (_input: RequestInfo | URL) => ({
      ok: true,
      status: 200,
      headers: new Headers({
        'content-type': 'image/webp',
        'x-media-duration-seconds': '4',
        'etag': '"poster-test"',
      }),
      blob: async () => new Blob(['poster'], { type: 'image/webp' }),
    }))
    vi.stubGlobal('fetch', fetchThumb)
    vi.stubGlobal('IntersectionObserver', undefined)
    const oldCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const oldRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:video-poster') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    const scopedVideo = { ...sampleVideo, posterScope: 'personal:picker-test' }
    const pickerItems: readonly MediaAssetRecord[] = [sampleImage, scopedVideo]
    const tSpy = vi.fn((key: MediaLibraryMessageKey): string => t(key))

    function MultiSelectPickerFixture(): React.ReactElement {
      const [open, setOpen] = useState(true)
      const [selectedIds, setSelectedIds] = useState<ReadonlySet<MediaAssetId>>(() => new Set())
      const onToggleSelect = useCallback((asset: MediaAssetRecord): void => {
        setSelectedIds((current) => {
          const next = new Set(current)
          if (next.has(asset.id)) next.delete(asset.id)
          else next.add(asset.id)
          return next
        })
      }, [])

      return (
        <MediaPickerModal
          open={open}
          multiple
          items={pickerItems}
          selectedIds={selectedIds}
          search=""
          loading={false}
          t={tSpy}
          onSearchChange={() => {}}
          onToggleSelect={onToggleSelect}
          onConfirm={() => {}}
          onCancel={() => { setOpen(false) }}
        />
      )
    }

    render(<MultiSelectPickerFixture />)
    await act(async () => { for (let tick = 0; tick < 8; tick++) await Promise.resolve() })
    const selectionLabel = t('mediaLibrary.selectItem')
    const labelReads = (): number => tSpy.mock.calls.filter(([key]) => key === 'mediaLibrary.selectItem').length
    let settledReads = labelReads()
    expect(settledReads).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: selectionLabel })[0]!)
    await act(async () => { for (let tick = 0; tick < 8; tick++) await Promise.resolve() })
    let nextSettledReads = labelReads()
    expect(nextSettledReads - settledReads).toBe(2)
    settledReads = nextSettledReads
    fireEvent.click(screen.getAllByRole('button', { name: selectionLabel })[1]!)
    await act(async () => { for (let tick = 0; tick < 8; tick++) await Promise.resolve() })
    nextSettledReads = labelReads()
    expect(nextSettledReads - settledReads).toBe(2)
    const selectedThumbs = [...document.querySelectorAll<HTMLImageElement>('[class*=pickerMiniStack] img')]
    expect(selectedThumbs).toHaveLength(2)
    expect(selectedThumbs.some(image => image.src === 'blob:video-poster')).toBe(true)
    expect(fetchThumb).toHaveBeenCalledTimes(1)
    expect(fetchThumb.mock.calls[0]?.[0]).toContain('&edge=720&pv=2')

    const videos = document.querySelectorAll('video')
    expect(videos).toHaveLength(0)
    const mask = document.querySelector('[role="presentation"] > div')
    expect(mask).not.toBeNull()
    if (!(mask instanceof HTMLElement)) throw new Error('Expected the modal mask')
    expect(mask.style.backdropFilter).toBe('none')

    fireEvent.click(screen.getByRole('button', { name: t('mediaLibrary.cancel') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.querySelector('video')).toBeNull()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    if (oldCreateObjectUrl === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
    else Object.defineProperty(URL, 'createObjectURL', oldCreateObjectUrl)
    if (oldRevokeObjectUrl === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
    else Object.defineProperty(URL, 'revokeObjectURL', oldRevokeObjectUrl)
  })

  it('shows a static video thumbnail and mounts one preview after a sustained hover', async () => {
    vi.useFakeTimers()
    const fetchThumb = vi.fn(async (_input: RequestInfo | URL) => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'image/webp', 'x-media-duration-seconds': '4' }),
      blob: async () => new Blob(['poster'], { type: 'image/webp' }),
    }))
    vi.stubGlobal('fetch', fetchThumb)
    vi.stubGlobal('IntersectionObserver', undefined)
    const oldCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const oldRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:video-poster-hover') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const videoOne = { ...sampleVideo, id: 'poster-video-one' as MediaAssetId, version: 'poster-one' }
    const videoTwo = { ...sampleVideo, id: 'poster-video-two' as MediaAssetId, version: 'poster-two' }
    const view = render(
      <div>
        <AssetCard asset={videoOne} fit="cover" t={t} />
        <AssetCard asset={videoTwo} fit="cover" t={t} />
      </div>,
    )
    const first = document.querySelector('[data-asset-key$=":poster-video-one"]')
    const second = document.querySelector('[data-asset-key$=":poster-video-two"]')
    if (!(first instanceof HTMLElement) || !(second instanceof HTMLElement)) throw new Error('Expected video cards')

    await act(async () => {
      for (let tick = 0; tick < 8; tick++) await Promise.resolve()
    })
    expect(first.querySelector('img')?.src).toBe('blob:video-poster-hover')
    expect(fetchThumb).toHaveBeenCalledTimes(2)
    expect(fetchThumb.mock.calls[0]?.[0]).toContain('&edge=720&pv=2')
    expect(first.querySelector('video')).toBeNull()
    expect(first.textContent).toContain('0:04')
    fireEvent.mouseEnter(first)
    act(() => { vi.advanceTimersByTime(349) })
    expect(first.querySelector('video')).toBeNull()
    act(() => { vi.advanceTimersByTime(1) })
    expect(first.querySelector('video')).not.toBeNull()
    expect(play).toHaveBeenCalledTimes(1)

    fireEvent.mouseEnter(second)
    act(() => { vi.advanceTimersByTime(350) })
    expect(first.querySelector('video')).toBeNull()
    expect(second.querySelector('video')).not.toBeNull()
    expect(document.querySelectorAll('video')).toHaveLength(1)
    const preview = second.querySelector('video')
    if (!(preview instanceof HTMLVideoElement)) throw new Error('Expected the mounted preview')
    expect(preview.className).not.toContain('videoPreviewReady')
    fireEvent(preview, new Event('playing'))
    expect(preview.className).toContain('videoPreviewReady')

    fireEvent.scroll(window)
    expect(second.querySelector('video')).toBeNull()
    fireEvent.mouseLeave(second)
    fireEvent.mouseEnter(first)
    fireEvent.scroll(window)
    act(() => { vi.advanceTimersByTime(400) })
    expect(first.querySelector('video')).toBeNull()
    view.unmount()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    if (oldCreateObjectUrl === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
    else Object.defineProperty(URL, 'createObjectURL', oldCreateObjectUrl)
    if (oldRevokeObjectUrl === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
    else Object.defineProperty(URL, 'revokeObjectURL', oldRevokeObjectUrl)
  })

  it('renders minimalist MediaLibraryPage with tabs, time groups, filter menu, batch pill, and preview modal', () => {
    const onViewChange = vi.fn()
    const onKindFilterChange = vi.fn()
    const onToggleSelectId = vi.fn()
    const onDownloadZip = vi.fn()
    const onOpenDetail = vi.fn()
    const onRefreshExpired = vi.fn()
    const todayAsset: MediaAssetRecord = {
      ...sampleImage,
      id: 'asset-today' as MediaAssetId,
      name: 'today-shot.png',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }

    render(
      <MediaLibraryPage
        view="all"
        sources={[]}
        collections={[]}
        items={[todayAsset, sampleImage]}
        counts={{ all: 2, favorites: 0, subjects: 1, uploads: 2, outputs: 0, byCollection: {} }}
        loading={false}
        cursorExpired
        hasMore={false}
        search=""
        kindFilter="all"
        roleFilter="all"
        sort="newest"
        fit="cover"
        multiSelect={false}
        selectedIds={new Set([todayAsset.id])}
        detailAsset={todayAsset}
        t={t}
        onViewChange={onViewChange}
        onSelectCollection={() => {}}
        onCreateCollection={() => {}}
        onSelectSharedSource={() => {}}
        onSearchChange={() => {}}
        onKindFilterChange={onKindFilterChange}
        onRoleFilterChange={() => {}}
        onSortChange={() => {}}
        onToggleFit={() => {}}
        onToggleMultiSelect={() => {}}
        onToggleSelectId={onToggleSelectId}
        onUploadFiles={() => {}}
        onLoadMore={() => {}}
        onRefreshExpired={onRefreshExpired}
        onOpenDetail={onOpenDetail}
        onToggleFavorite={() => {}}
        onImportAsset={() => {}}
        onUpdateAsset={() => {}}
        onRemoveAssets={() => {}}
        onDownloadZip={onDownloadZip}
      />,
    )

    expect(screen.getByRole('heading', { name: '库' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '今天' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '更早的' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(onRefreshExpired).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '上传' }))
    expect(onViewChange).toHaveBeenCalledWith('uploads')

    fireEvent.click(screen.getByRole('button', { name: '筛选与排序' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '图片' }))
    expect(onKindFilterChange).toHaveBeenCalledWith('image')

    fireEvent.click(screen.getByRole('button', { name: 'ZIP 下载' }))
    expect(onDownloadZip).toHaveBeenCalledWith([todayAsset.id])

    expect(screen.getByRole('dialog', { name: 'today-shot.png' })).toBeTruthy()
  })

  it('renders MediaLibraryTab, MediaPickerModal, and Toast', () => {
    const onConfirm = vi.fn()
    render(
      <div>
        <MediaLibraryTab
          view="all"
          search=""
          items={[sampleImage]}
          loading={false}
          t={t}
          onViewChange={() => {}}
          onSearchChange={() => {}}
          onUploadFiles={() => {}}
          onOpenFullPage={() => {}}
          onInsert={() => {}}
          onToggleFavorite={() => {}}
        />
        <MediaPickerModal
          open
          multiple
          items={[sampleImage]}
          selectedIds={new Set([sampleImage.id])}
          search=""
          loading={false}
          t={t}
          onSearchChange={() => {}}
          onToggleSelect={() => {}}
          onConfirm={onConfirm}
          onCancel={() => {}}
        />
        <MediaLibraryToast message={t('mediaLibrary.toast.uploaded')} />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: '确认选用' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status').textContent).toBe('已存入库')
  })

  it('supports merged Favorites (常用) tab, inline rename, and unified favorite toggle in preview modal', () => {
    const onUpdateAsset = vi.fn()
    const onToggleFavorite = vi.fn()
    render(
      <MediaLibraryPage
        view="favorites"
        sources={[]}
        collections={[]}
        items={[sampleImage]}
        counts={{ all: 1, favorites: 1, subjects: 1, uploads: 1, outputs: 0, byCollection: {} }}
        loading={false}
        hasMore={false}
        search=""
        kindFilter="all"
        roleFilter="all"
        sort="newest"
        fit="cover"
        multiSelect={false}
        selectedIds={new Set()}
        detailAsset={sampleImage}
        t={t}
        onViewChange={() => {}}
        onSelectCollection={() => {}}
        onCreateCollection={() => {}}
        onSelectSharedSource={() => {}}
        onSearchChange={() => {}}
        onKindFilterChange={() => {}}
        onRoleFilterChange={() => {}}
        onSortChange={() => {}}
        onToggleFit={() => {}}
        onToggleMultiSelect={() => {}}
        onToggleSelectId={() => {}}
        onUploadFiles={() => {}}
        onLoadMore={() => {}}
        onRefreshExpired={() => {}}
        onOpenDetail={() => {}}
        onToggleFavorite={onToggleFavorite}
        onImportAsset={() => {}}
        onUpdateAsset={onUpdateAsset}
        onRemoveAssets={() => {}}
        onDownloadZip={() => {}}
      />,
    )

    expect(screen.getByRole('button', { name: '上传文件' })).toBeTruthy()

    const nameInput = screen.getByRole('textbox', { name: '名称' })
    fireEvent.change(nameInput, { target: { value: '黑墨镜' } })
    fireEvent.blur(nameInput)
    expect(onUpdateAsset).toHaveBeenCalledWith(sampleImage.id, { name: '黑墨镜' })

    const pinSwitches = screen.getAllByRole('button', { name: '取消常用' })
    fireEvent.click(pinSwitches[pinSwitches.length - 1]!)
    expect(onToggleFavorite).toHaveBeenCalledWith(sampleImage)
  })

  it('offers cross-entry @ mention for ordinary chat (strips @token) and video generation', async () => {
    const attachAsset = vi.fn()
    let focus: string | null = null
    const source = createLibraryMentionSource({
      toolFocus: () => focus,
      assets: () => [sampleImage],
      attachAsset,
      waitIfPendingAttach: async () => false,
      frequentGroup: () => t('mediaLibrary.mention.frequentGroup'),
      recentGroup: () => t('mediaLibrary.mention.recentGroup'),
      attachHint: () => t('mediaLibrary.mention.attachHint'),
      videoHint: () => t('mediaLibrary.mention.videoHint'),
      loadingError: () => t('mediaLibrary.mention.loading'),
      missingError: () => t('mediaLibrary.mention.missing'),
    })
    const session = { sessionId: 'sess-1' as SessionId } as never
    const req = { query: '', position: 'inline' as const, drilled: false, signal: new AbortController().signal }

    const chatRows = await source.candidates(session, req)
    expect(chatRows).toHaveLength(1)
    expect(chatRows[0]?.section).toBe('库 · 常用')

    const chatOutcome = source.onPick({
      candidate: chatRows[0]!,
      session,
      position: 'inline',
      via: 'menu',
      action: 'pick',
      span: { start: 0, end: 1, draftRev: 1 },
    })
    expect(attachAsset).toHaveBeenCalledWith('sess-1', sampleImage)
    expect(chatOutcome).toEqual({ text: '' })

    focus = 'image2'
    expect(await source.candidates(session, req)).toEqual([])

    focus = 'generate-video'
    const videoRows = await source.candidates(session, req)
    expect(videoRows).toHaveLength(1)
    const videoOutcome = source.onPick({
      candidate: videoRows[0]!,
      session,
      position: 'inline',
      via: 'menu',
      action: 'pick',
      span: { start: 0, end: 1, draftRev: 1 },
    })
    expect(videoOutcome && typeof videoOutcome === 'object' && 'insert' in videoOutcome ? videoOutcome.insert.source : undefined)
      .toBe(MEDIA_LIBRARY_MENTION_SOURCE)
  })

  it('offers cross-session subjects in video generation @ menu and stages draft attachment on pick', async () => {
    const attachSubject = vi.fn()
    let focused = false
    let pending = false
    const source = createVideoSubjectSource({
      isVideoFocused: () => focused,
      subjects: () => [sampleImage],
      attachSubject,
      waitIfPendingAttach: async () => pending,
      group: () => t('mediaLibrary.videoSubject.group'),
      hint: () => t('mediaLibrary.videoSubject.hint'),
      loadingError: () => t('mediaLibrary.videoSubject.loading'),
      missingError: () => t('mediaLibrary.videoSubject.missing'),
    })
    const session = { sessionId: 'sess-1' as SessionId } as never
    const req = { query: 'hat', position: 'inline' as const, drilled: false, signal: new AbortController().signal }

    expect(await source.candidates(session, req)).toEqual([])
    focused = true
    const candidates = await source.candidates(session, req)
    expect(candidates).toHaveLength(1)
    expect(candidates[0]?.name).toBe('autumn-hat.png')
    expect(candidates[0]?.section).toBe('库 · 常用')

    const outcome = source.onPick({
      candidate: candidates[0]!,
      session,
      position: 'inline',
      via: 'menu',
      action: 'pick',
      span: { start: 0, end: 4, draftRev: 1 },
    })
    expect(attachSubject).toHaveBeenCalledWith('sess-1', sampleImage)
    expect(outcome && typeof outcome === 'object' && 'insert' in outcome ? outcome.insert.source : undefined)
      .toBe(MEDIA_LIBRARY_VIDEO_SUBJECT_SOURCE)

    const ref = outcome && typeof outcome === 'object' && 'insert' in outcome ? outcome.insert.ref : ''
    expect(source.codec?.clipboardText(ref)).toBe('@autumn-hat.png')
    await expect(source.codec?.serialize(ref, req.signal)).resolves.toBe('@autumn-hat.png')

    pending = true
    await expect(source.codec?.serialize(ref, req.signal)).rejects.toThrow('素材正在加载')
  })

  it('confirms batch removal in place inside the batch bar without opening a modal', () => {
    const onRemoveAssets = vi.fn()
    const onClearSelection = vi.fn()
    const onOpenDetail = vi.fn()

    function BatchRemoveFixture(): React.ReactElement {
      const [selectedIds, setSelectedIds] = useState<ReadonlySet<MediaAssetId>>(
        () => new Set([sampleImage.id, sampleVideo.id]),
      )
      const [detailAsset, setDetailAsset] = useState<MediaAssetRecord | undefined>(sampleImage)

      return (
        <MediaLibraryPage
          view="all"
          sources={[]}
          collections={[]}
          items={[sampleImage, sampleVideo]}
          counts={{ all: 2, favorites: 0, subjects: 1, uploads: 1, outputs: 1, byCollection: {} }}
          loading={false}
          hasMore={false}
          search=""
          kindFilter="all"
          roleFilter="all"
          sort="newest"
          fit="cover"
          multiSelect
          selectedIds={selectedIds}
          {...detailAsset === undefined ? {} : { detailAsset }}
          t={t}
          onViewChange={() => {}}
          onSelectCollection={() => {}}
          onCreateCollection={() => {}}
          onSelectSharedSource={() => {}}
          onSearchChange={() => {}}
          onKindFilterChange={() => {}}
          onRoleFilterChange={() => {}}
          onSortChange={() => {}}
          onToggleFit={() => {}}
          onToggleMultiSelect={() => {}}
          onToggleSelectId={(id) => {
            setSelectedIds((current) => {
              const next = new Set(current)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              return next
            })
          }}
          onClearSelection={onClearSelection}
          onUploadFiles={() => {}}
          onLoadMore={() => {}}
          onOpenDetail={(asset) => {
            onOpenDetail(asset)
            setDetailAsset(asset)
          }}
          onToggleFavorite={() => {}}
          onImportAsset={() => {}}
          onUpdateAsset={() => {}}
          onRemoveAssets={onRemoveAssets}
          onDownloadZip={() => {}}
        />
      )
    }

    render(<BatchRemoveFixture />)

    const removeBtn = screen.getByRole('button', { name: '移出' })
    fireEvent.click(removeBtn)

    // No modal dialog should open for batch removal confirmation.
    expect(screen.queryByRole('dialog', { name: '移出库' })).toBeNull()
    const batchRegion = screen.getByRole('region', { name: '批量选择' })
    const inlineHint = screen.getByText('仅从库中移出，不删原文件')
    expect(batchRegion.contains(inlineHint)).toBe(true)

    const cancelBtn = screen.getByRole('button', { name: '取消' })
    expect(document.activeElement).toBe(cancelBtn)

    // Clicking inside the batch bar keeps inline confirmation open.
    fireEvent.pointerDown(inlineHint)
    expect(screen.getByRole('button', { name: '确认移出' })).toBeTruthy()

    // Canceling closes confirmation and restores focus to the remove button.
    fireEvent.click(cancelBtn)
    expect(screen.queryByRole('button', { name: '确认移出' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '移出' }))
    expect(onRemoveAssets).not.toHaveBeenCalled()

    // Clicking outside the batch bar dismisses inline confirmation.
    fireEvent.click(screen.getByRole('button', { name: '移出' }))
    expect(screen.getByRole('button', { name: '确认移出' })).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('button', { name: '确认移出' })).toBeNull()

    // Changing selection while confirming resets inline confirmation automatically.
    fireEvent.click(screen.getByRole('button', { name: '移出' }))
    expect(screen.getByRole('button', { name: '确认移出' })).toBeTruthy()
    const selectButtons = screen.getAllByRole('button', { name: '选择' })
    fireEvent.click(selectButtons[1]!)
    expect(screen.queryByRole('button', { name: '确认移出' })).toBeNull()

    // Escape closes inline confirmation first, then clears selection on a second Escape when detail is closed.
    fireEvent.click(screen.getByRole('button', { name: '移出' }))
    fireEvent.click(screen.getByRole('button', { name: '确认移出' }))
    expect(onRemoveAssets).toHaveBeenCalledWith([sampleImage.id])
    expect(onOpenDetail).toHaveBeenCalledWith(undefined)

    // Verify Escape ordering when detail is closed.
    fireEvent.click(screen.getByRole('button', { name: '移出' }))
    expect(screen.getByRole('button', { name: '确认移出' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: '确认移出' })).toBeNull()
    expect(onClearSelection).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClearSelection).toHaveBeenCalledTimes(1)
  })
})
