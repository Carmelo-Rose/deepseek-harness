/** In-workbench character desk. Catalogs and generation stay on the image2 host. */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  Button, IconCloseOutlineRegular, IconDownloadOutlineRegular, IconPlusOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  IMAGE2_ASPECT_RATIOS, IMAGE2_CHARACTER_VARIANT_COUNTS,
} from '@deepseek-ai/dsh-image2-mode/types'
import type {
  Image2AspectRatio, Image2CharacterGenerateRequest, Image2CharacterGenerateResult,
  Image2CharacterVariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { characterDeskWindow, closeCharacterDesk } from './character-desk-window.ts'
import {
  clearCharacterHistory, createCharacterBatchId, deleteCharacterHistory, readCharacterDraft, readCharacterHistory, writeCharacterDraft,
  writeCharacterHistory, type CharacterDeskDraft, type CharacterHistoryRecord,
} from './character-history.ts'
import { downloadImage, extensionOf } from './download-image.ts'
import { Image2Lightbox } from './Image2Lightbox.tsx'
import { CHARACTER_STYLES, characterPrompt, type CharacterPromptReference, type CharacterStyleId } from './character-styles.ts'
import css from './CharacterDesk.module.css'

/** Host calls the desk panel needs. */
export interface CharacterDeskInject {
  generate: (request: Image2CharacterGenerateRequest) => Promise<Image2CharacterGenerateResult>
}

/** Props of the character desk panel. */
export type CharacterDeskProps = PropsLocale<'image2'> & CharacterDeskInject & {
  /** Session this mounted desk belongs to. */
  sessionId: SessionId
}

interface PickedImage {
  readonly id: string
  readonly name: string
  readonly detail: string
  readonly uploaded: boolean
  readonly image: string
}

interface ResultCard {
  readonly id: string
  readonly batchId: string
  readonly status: 'pending' | 'failed' | 'ready'
  readonly message?: string
  readonly imageUrl?: string
  readonly prompt?: string
  readonly summary?: string
}

interface ResultViewer {
  readonly images: readonly string[]
  readonly index: number
}

/**
 * Render the hero-image workbench in the session that opened it.
 * While open, that session's composer is hidden and the desk offers a home exit.
 * Another session renders nothing and keeps its composer.
 * @param props - locale, host calls, and the mounted session.
 * @returns the desk, or nothing when it is closed or belongs to another session.
 */
export function CharacterDesk({ t, generate, sessionId }: CharacterDeskProps) {
  const owner = useSyncExternalStore(
    listener => characterDeskWindow.subscribe(listener),
    () => characterDeskWindow.getSnapshot(),
  )
  const open = owner === sessionId

  useEffect(() => {
    if (!open) return
    document.documentElement.setAttribute('data-character-desk', '')
    return () => { document.documentElement.removeAttribute('data-character-desk') }
  }, [open])
  const [portrait, setPortrait] = useState<PickedImage | undefined>()
  const [costume, setCostume] = useState<PickedImage | undefined>()
  const [pose, setPose] = useState<PickedImage | undefined>()
  const [products, setProducts] = useState<readonly PickedImage[]>([])
  const [styleId, setStyleId] = useState('realistic')
  const [ratio, setRatio] = useState<Image2AspectRatio>('3:4')
  const [variants, setVariants] = useState<Image2CharacterVariantCount>(1)
  const [prompt, setPrompt] = useState('')
  const [promptEdited, setPromptEdited] = useState(false)
  const [promptOpen, setPromptOpen] = useState(false)
  const [results, setResults] = useState<readonly ResultCard[]>([])
  const [history, setHistory] = useState<readonly CharacterHistoryRecord[]>([])
  /** Older in-flight runs demoted out of 生成结果; shown as busy tiles in 生成记录. */
  const [pendingHistory, setPendingHistory] = useState<readonly ResultCard[]>([])
  const [viewer, setViewer] = useState<ResultViewer>()
  const [notice, setNotice] = useState('')
  const [hydrated, setHydrated] = useState(false)
  /** Batch id of the run currently shown in 生成结果; older in-flight runs only notify via the form. */
  const latestBatch = useRef<string | null>(null)

  useEffect(() => {
    if (!open) {
      setHydrated(false)
      return
    }
    let cancelled = false
    void Promise.all([readCharacterHistory(), readCharacterDraft()]).then(([rows, saved]) => {
      if (cancelled) return
      setHistory(rows)
      if (saved !== undefined) {
        applyDraft(saved, {
          setPortrait, setCostume, setPose, setProducts, setStyleId, setRatio, setVariants, setPrompt, setPromptEdited,
        })
      }
      setHydrated(true)
    })
    return () => { cancelled = true }
  }, [open])

  const draft = useMemo(() => characterPrompt({
    styleId,
    portrait: referenceOf(portrait),
    costume: referenceOf(costume),
    pose: referenceOf(pose),
    products: products.map(item => item.name),
  }), [costume, portrait, pose, products, styleId])

  useEffect(() => {
    if (!promptEdited) setPrompt(draft)
  }, [draft, promptEdited])

  useEffect(() => {
    if (!open || !hydrated) return
    const payload: CharacterDeskDraft = {
      ...(portrait !== undefined ? { portrait } : {}),
      ...(costume !== undefined ? { costume } : {}),
      ...(pose !== undefined ? { pose } : {}),
      products,
      styleId,
      ratio,
      variants,
      prompt,
      promptEdited,
    }
    const timer = window.setTimeout(() => {
      void writeCharacterDraft(payload).catch((error: unknown) => {
        // Draft persistence is best-effort; generation and history still work without it.
        void error
      })
    }, 200)
    return () => { window.clearTimeout(timer) }
  }, [costume, hydrated, open, portrait, pose, products, prompt, promptEdited, ratio, styleId, variants])

  const uploadPortrait = useCallback((file: File): void => {
    void readUpload(file).then((image) => {
      setPortrait({ id: file.name, name: file.name, detail: '', uploaded: true, image })
    })
  }, [])
  const clearPortrait = useCallback((): void => { setPortrait(undefined) }, [])
  const openPortrait = useCallback((): void => {
    if (portrait === undefined) return
    setViewer({ images: [portrait.image], index: 0 })
  }, [portrait])
  const uploadCostume = useCallback((file: File): void => {
    void readUpload(file).then((image) => {
      setCostume({ id: file.name, name: file.name, detail: '', uploaded: true, image })
    })
  }, [])
  const clearCostume = useCallback((): void => { setCostume(undefined) }, [])
  const openCostume = useCallback((): void => {
    if (costume === undefined) return
    setViewer({ images: [costume.image], index: 0 })
  }, [costume])
  const uploadPose = useCallback((file: File): void => {
    void readUpload(file).then((image) => {
      setPose({ id: file.name, name: file.name, detail: '', uploaded: true, image })
    })
  }, [])
  const clearPose = useCallback((): void => { setPose(undefined) }, [])
  const openPose = useCallback((): void => {
    if (pose === undefined) return
    setViewer({ images: [pose.image], index: 0 })
  }, [pose])
  const openResult = useCallback((batch: readonly ResultCard[], card: ResultCard): void => {
    const images = batch.flatMap(item => item.imageUrl === undefined ? [] : [item.imageUrl])
    const cursor = images.indexOf(card.imageUrl ?? '')
    if (images.length === 0 || cursor < 0) return
    setViewer({ images, index: cursor })
  }, [])
  const downloadResult = useCallback((card: ResultCard, index: number): void => {
    if (card.imageUrl === undefined) return
    const mediaType = mediaTypeOfDataUrl(card.imageUrl)
    void downloadImage(card.imageUrl, `character-${String(index + 1)}.${extensionOf(mediaType)}`, mediaType)
  }, [])
  const deleteResult = useCallback((card: ResultCard): void => {
    setResults(current => current.filter(item => item.id !== card.id))
  }, [])
  const clearHistory = useCallback((): void => {
    void clearCharacterHistory().then(() => { setHistory([]) })
  }, [])
  const changeViewerCursor = useCallback((index: number): void => {
    setViewer(current => current === undefined ? current : { images: current.images, index })
  }, [])
  const closeViewer = useCallback((): void => { setViewer(undefined) }, [])
  const downloadViewer = useCallback((): void => {
    if (viewer === undefined) return
    const src = viewer.images[viewer.index]
    if (src === undefined) return
    const mediaType = mediaTypeOfDataUrl(src)
    void downloadImage(src, `character-${String(viewer.index + 1)}.${extensionOf(mediaType)}`, mediaType)
  }, [viewer])

  if (!open) return null

  const addProduct = (file: File) => {
    void readUpload(file).then((image) => {
      setProducts(current => [...current, {
        id: `${file.name}:${String(current.length)}`, name: file.name, detail: '', uploaded: true, image,
      }])
    })
  }

  const referenceFilled = [portrait, costume, pose].filter(item => item !== undefined).length
  const referencesReady = referenceFilled === 3

  const onGenerate = () => {
    if (portrait === undefined || costume === undefined || pose === undefined) {
      setNotice(t('character.generate.references'))
      return
    }
    const images = [portrait.image, costume.image, pose.image, ...products.map(item => item.image)]
    if (images.length > 6) {
      setNotice(t('character.generate.tooMany'))
      return
    }
    const text = prompt.trim()
    if (text === '') {
      setNotice(t('character.generate.prompt'))
      return
    }
    setNotice('')
    const batchId = createCharacterBatchId()
    const summary = [portrait.name, costume.name, pose.name].filter(Boolean).join(' + ') || t('character.history.custom')
    const pending: ResultCard[] = Array.from({ length: variants }, (_, index) => ({
      id: `${batchId}:${String(index)}`,
      batchId,
      status: 'pending',
    }))
    // Latest run stays in 生成结果; ready pictures and still-busy older runs move into 生成记录.
    const flushed = readyHistoryRecords(results)
    if (flushed.length > 0) {
      setHistory(current => mergeHistory(flushed, current))
      void persistHistory(flushed, (message) => { setNotice(message) }, t('character.history.failed'))
    }
    const demoted = results.filter(card => card.status === 'pending')
    if (demoted.length > 0) {
      setPendingHistory(current => [...demoted, ...current.filter(card => !demoted.some(item => item.id === card.id))])
    }
    latestBatch.current = batchId
    setResults(pending)
    void generate({ prompt: text, aspectRatio: ratio, variants, images }).then(async (result) => {
      if (!result.ok) {
        const message = deskNotice(result.error.message, t('character.generate.failed'), t('character.generate.apiKey'))
        if (latestBatch.current === batchId) {
          setResults(current => failBatch(current, batchId, message))
        } else {
          setPendingHistory(current => failBatch(current, batchId, message))
        }
        return
      }
      const records: CharacterHistoryRecord[] = result.value.images.map((imageUrl, index) => ({
        id: `${batchId}:${String(index)}`,
        createdAt: Date.now(),
        imageUrl,
        prompt: text,
        summary: result.value.images.length > 1 ? `${summary} · ${String(index + 1)}/${String(result.value.images.length)}` : summary,
      }))
      if (latestBatch.current !== batchId) {
        // An older run finished after a newer one replaced it — go straight to history.
        setPendingHistory(current => current.filter(card => card.batchId !== batchId))
        setHistory(current => mergeHistory(records, current))
        await persistHistory(records, (message) => { setNotice(message) }, t('character.history.failed'))
        return
      }
      setResults(records.map((record): ResultCard => ({
        id: record.id,
        batchId,
        status: 'ready',
        imageUrl: record.imageUrl,
        prompt: record.prompt,
        summary: record.summary,
      })))
      // Persist immediately so a refresh still shows these pictures in 生成记录.
      setHistory(current => mergeHistory(records, current))
      await persistHistory(records, (message) => { setNotice(message) }, t('character.history.failed'))
    }).catch(() => {
      if (latestBatch.current === batchId) {
        setResults(current => failBatch(current, batchId, t('character.generate.failed')))
      } else {
        setPendingHistory(current => failBatch(current, batchId, t('character.generate.failed')))
      }
    })
  }

  const forgetHistory = (id: string) => {
    setHistory(current => current.filter(item => item.id !== id))
    void deleteCharacterHistory(id).catch(() => { setNotice(t('character.history.failed')) })
  }

  const forgetPending = (id: string) => {
    setPendingHistory(current => current.filter(item => item.id !== id))
  }

  // Ready pictures stay in 生成结果; the same rows are persisted but hidden here until the next run.
  const historyVisible = history.filter(item => !results.some(card => card.status === 'ready' && card.id === item.id))
  const historyCount = historyVisible.length + pendingHistory.length

  return <section className={css.panel} aria-label={t('character.window.title')}>
    <div className={css.head}>
      <div className={css.brand}>
        <h2 className={css.title}>{t('character.window.title')}</h2>
        <p className={css.subtitle}>{t('character.window.subtitle')}</p>
      </div>
      <Button className={css.home} variant="primary" size="sm" onClick={closeCharacterDesk}>
        {t('character.window.home')}
      </Button>
    </div>
    <div className={css.layout}>
      <div className={css.main}>
        <section className={css.section}>
          <h3 className={css.sectionTitle}>{t('character.section.references')}</h3>
          <div className={css.slots}>
            <ReferenceSlot
              pickTitle={t('character.slot.pick.portrait')}
              pickHint={t('character.slot.hint')}
              image={portrait}
              openLabel={t('character.result.open')}
              deleteLabel={t('character.result.delete')}
              onUpload={uploadPortrait}
              onClear={clearPortrait}
              onOpen={openPortrait}
            />
            <ReferenceSlot
              pickTitle={t('character.slot.pick.costume')}
              pickHint={t('character.slot.hint')}
              image={costume}
              openLabel={t('character.result.open')}
              deleteLabel={t('character.result.delete')}
              onUpload={uploadCostume}
              onClear={clearCostume}
              onOpen={openCostume}
            />
            <ReferenceSlot
              pickTitle={t('character.slot.pick.pose')}
              pickHint={t('character.slot.hint')}
              image={pose}
              openLabel={t('character.result.open')}
              deleteLabel={t('character.result.delete')}
              onUpload={uploadPose}
              onClear={clearPose}
              onOpen={openPose}
            />
          </div>
          <div
            className={css.productZone}
            onDragOver={(event) => { event.preventDefault() }}
            onDrop={(event) => { takeDrop(event, addProduct) }}
          >
            <label className={css.productAdd}>
              <span className={css.mark}><IconPlusOutlineRegular size={16} /></span>
              <span className={css.productCopy}>
                <span className={css.pickTitle}>{t('character.slot.product')}</span>
                <span className={css.hint}>{t('character.product.hint')}</span>
              </span>
              <input className={css.file} type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file !== undefined) addProduct(file)
              }} />
            </label>
            {products.length > 0 && <div className={css.products}>
              {products.map((item, index) => <div key={item.id} className={css.product}>
                <button
                  type="button"
                  className={css.productOpen}
                  aria-label={t('character.result.open')}
                  onClick={() => { setViewer({ images: products.map(entry => entry.image), index }) }}
                >
                  <img className={css.productShot} src={item.image} alt={item.name} draggable={false} />
                </button>
                <button
                  type="button"
                  className={css.slotClear}
                  aria-label={t('character.remove')}
                  onClick={(event) => {
                    event.stopPropagation()
                    setProducts(current => current.filter(entry => entry.id !== item.id))
                  }}
                >
                  <IconCloseOutlineRegular size={12} />
                </button>
              </div>)}
            </div>}
          </div>
        </section>
        <section className={css.section}>
          <div className={css.sectionHead}>
            <h3 className={css.sectionTitle}>{t('character.section.frame')}</h3>
            <button type="button" className={css.choice} aria-pressed={promptOpen} onClick={() => { setPromptOpen(value => !value) }}>
              {promptOpen ? t('character.prompt.hide') : t('character.prompt.show')}
            </button>
          </div>
          <span className={css.slotLabel}>{t('character.style')}</span>
          <select
            id="character-style"
            className={css.select}
            aria-label={t('character.style')}
            value={styleId}
            onChange={(event) => { setStyleId(event.target.value) }}
          >
            {CHARACTER_STYLES.map(style => <option key={style.id} value={style.id}>{t(styleLabelKey(style.id))}</option>)}
          </select>
          <span className={css.slotLabel}>{t('character.ratio')}</span>
          <div className={css.track} role="radiogroup" aria-label={t('character.ratio')}>
            {IMAGE2_ASPECT_RATIOS.map(item => <button key={item} type="button" className={css.segment} aria-pressed={ratio === item} onClick={() => { setRatio(item) }}>{item}</button>)}
          </div>
          <span className={css.slotLabel}>{t('character.count')}</span>
          <div className={css.track} role="radiogroup" aria-label={t('character.count')}>
            {IMAGE2_CHARACTER_VARIANT_COUNTS.map(count => <button key={count} type="button" className={css.segment} aria-pressed={variants === count} onClick={() => { setVariants(count) }}>{t('character.count.option', { count })}</button>)}
          </div>
          {promptOpen && <div className={css.row}>
            <button type="button" className={css.choice} onClick={() => { setPromptEdited(false); setPrompt(draft) }}>{t('character.prompt.reset')}</button>
          </div>}
          {promptOpen && <textarea className={css.prompt} aria-label={t('character.prompt')} value={prompt} onChange={(event) => { setPromptEdited(true); setPrompt(event.target.value) }} />}
        </section>
        <section className={css.section}>
          <h3 className={css.sectionTitle}>{t('character.section.generate')}</h3>
          {notice !== '' && <p className={css.notice} role="status">{notice}</p>}
          <button type="button" className={css.generate} disabled={!referencesReady} onClick={onGenerate}>
            {t('character.generate', { filled: referenceFilled })}
          </button>
        </section>
      </div>
      <div className={css.side}>
        <section className={css.section}>
          <h3 className={css.sectionTitle}>{t('character.result')}</h3>
          {results.length === 0 ? <p className={css.guide}>{t('character.result.empty')}</p> : <div className={css.result}>
            {groupBatches(results).map(batch => <div key={batch[0]?.id} className={css.batch}>
              {batch.map((card, index) => <ResultTile
                key={card.id}
                card={card}
                batch={batch}
                index={index}
                pendingLabel={t('character.generate.busy')}
                failedLabel={t('character.generate.failed')}
                openLabel={t('character.result.open')}
                downloadLabel={t('character.result.download')}
                deleteLabel={t('character.result.delete')}
                onOpen={openResult}
                onDownload={downloadResult}
                onDelete={deleteResult}
              />)}
            </div>)}
          </div>}
        </section>
        <section className={css.section}>
          <div className={css.sectionHead}>
            <h3 className={css.sectionTitle}>{t('character.history', { count: historyCount })}</h3>
            {historyVisible.length > 0 && <Button size="sm" variant="ghost" onClick={clearHistory}>
              {t('character.history.clear')}
            </Button>}
          </div>
          <div className={css.history}>
            {pendingHistory.map(card => <div key={card.id} className={css.historyItem}>
              <div className={css.historyPending} role="status">
                {card.status === 'failed' ? (card.message ?? t('character.generate.failed')) : t('character.generate.busy')}
              </div>
              <button type="button" className={css.dismiss} aria-label={t('character.result.delete')} onClick={() => {
                forgetPending(card.id)
              }}>
                <IconCloseOutlineRegular size={12} />
              </button>
            </div>)}
            {historyVisible.map((item, index) => <div key={item.id} className={css.historyItem}>
              <button type="button" className={css.historyThumb} aria-label={t('character.result.open')} onClick={() => {
                setViewer({ images: historyVisible.map(entry => entry.imageUrl), index })
              }}>
                <img src={item.imageUrl} alt={item.summary} />
              </button>
              <button type="button" className={css.download} aria-label={t('character.result.download')} onClick={() => {
                const mediaType = mediaTypeOfDataUrl(item.imageUrl)
                void downloadImage(item.imageUrl, `character-${String(index + 1)}.${extensionOf(mediaType)}`, mediaType)
              }}>
                <IconDownloadOutlineRegular size={12} />
              </button>
              <button type="button" className={css.dismiss} aria-label={t('character.result.delete')} onClick={() => {
                setViewer(current => current?.images[current.index] === item.imageUrl ? undefined : current)
                forgetHistory(item.id)
              }}>
                <IconCloseOutlineRegular size={12} />
              </button>
            </div>)}
          </div>
        </section>
      </div>
    </div>
    {viewer !== undefined && <Image2Lightbox
      src={viewer.images[viewer.index]}
      name={undefined}
      t={t}
      cursor={viewer.index}
      total={viewer.images.length}
      onCursor={changeViewerCursor}
      onClose={closeViewer}
      onDownload={downloadViewer}
    />}
  </section>
}

function mediaTypeOfDataUrl(src: string): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));/i.exec(src)
  const type = match?.[1]?.toLowerCase()
  if (type === 'image/png' || type === 'image/jpeg' || type === 'image/webp' || type === 'image/gif') return type
  return 'image/png'
}

function groupBatches(cards: readonly ResultCard[]): ResultCard[][] {
  const groups: ResultCard[][] = []
  for (const card of cards) {
    const last = groups[groups.length - 1]
    if (last?.[0]?.batchId === card.batchId) last.push(card)
    else groups.push([card])
  }
  return groups
}

function failBatch(current: readonly ResultCard[], batchId: string, failure: string): readonly ResultCard[] {
  return current.map((card) => {
    if (card.batchId !== batchId || card.status !== 'pending') return card
    return { id: card.id, batchId: card.batchId, status: 'failed', message: failure }
  })
}

function applyDraft(
  saved: CharacterDeskDraft,
  setters: {
    setPortrait: (value: PickedImage | undefined) => void
    setCostume: (value: PickedImage | undefined) => void
    setPose: (value: PickedImage | undefined) => void
    setProducts: (value: readonly PickedImage[]) => void
    setStyleId: (value: string) => void
    setRatio: (value: Image2AspectRatio) => void
    setVariants: (value: Image2CharacterVariantCount) => void
    setPrompt: (value: string) => void
    setPromptEdited: (value: boolean) => void
  },
): void {
  const ratios: readonly string[] = IMAGE2_ASPECT_RATIOS
  const counts: readonly number[] = IMAGE2_CHARACTER_VARIANT_COUNTS
  setters.setPortrait(saved.portrait)
  setters.setCostume(saved.costume)
  setters.setPose(saved.pose)
  setters.setProducts(saved.products)
  setters.setStyleId(saved.styleId)
  if (ratios.includes(saved.ratio)) setters.setRatio(saved.ratio as Image2AspectRatio)
  if (counts.includes(saved.variants)) setters.setVariants(saved.variants as Image2CharacterVariantCount)
  setters.setPrompt(saved.prompt)
  setters.setPromptEdited(saved.promptEdited)
}

function readyHistoryRecords(cards: readonly ResultCard[]): CharacterHistoryRecord[] {
  const now = Date.now()
  const records: CharacterHistoryRecord[] = []
  for (const card of cards) {
    if (card.status !== 'ready' || card.imageUrl === undefined) continue
    records.push({
      id: card.id,
      createdAt: now,
      imageUrl: card.imageUrl,
      prompt: card.prompt ?? '',
      summary: card.summary ?? '',
    })
  }
  return records
}

function mergeHistory(
  records: readonly CharacterHistoryRecord[],
  current: readonly CharacterHistoryRecord[],
): CharacterHistoryRecord[] {
  return [...records, ...current.filter(item => !records.some(record => record.id === item.id))].slice(0, 12)
}

async function persistHistory(
  records: readonly CharacterHistoryRecord[],
  onFailed: (message: string) => void,
  failedMessage: string,
): Promise<void> {
  for (const record of records) {
    try {
      await writeCharacterHistory(record)
    } catch (error: unknown) {
      // Keep the finished picture on screen even when IndexedDB rejects the write.
      void error
      onFailed(failedMessage)
    }
  }
}

function ResultTile({
  card, batch, index, pendingLabel, failedLabel, openLabel, downloadLabel, deleteLabel, onOpen, onDownload, onDelete,
}: {
  card: ResultCard
  batch: readonly ResultCard[]
  index: number
  pendingLabel: string
  failedLabel: string
  openLabel: string
  downloadLabel: string
  deleteLabel: string
  onOpen: (batch: readonly ResultCard[], card: ResultCard) => void
  onDownload: (card: ResultCard, index: number) => void
  onDelete: (card: ResultCard) => void
}) {
  const open = useCallback((): void => { onOpen(batch, card) }, [batch, card, onOpen])
  const download = useCallback((): void => { onDownload(card, index) }, [card, index, onDownload])
  const remove = useCallback((): void => { onDelete(card) }, [card, onDelete])
  return <div className={css.preview}>
    <button type="button" className={css.dismiss} aria-label={deleteLabel} onClick={remove}>
      <IconCloseOutlineRegular size={12} />
    </button>
    {card.status === 'pending' && <p className={css.pending}>{pendingLabel}</p>}
    {card.status === 'failed' && <p className={css.notice} role="status">{card.message ?? failedLabel}</p>}
    {card.status === 'ready' && card.imageUrl !== undefined && <>
      <button type="button" className={css.resultOpen} aria-label={openLabel} onClick={open}>
        <img src={card.imageUrl} alt={card.summary ?? ''} draggable={false} />
      </button>
      <button type="button" className={css.download} aria-label={downloadLabel} onClick={download}>
        <IconDownloadOutlineRegular size={12} />
      </button>
    </>}
  </div>
}

function deskNotice(message: string, fallback: string, apiKey: string): string {
  const text = message.trim()
  if (text === '') return fallback
  if (/api\s*key/i.test(text)) return apiKey
  return text
}

function styleLabelKey(id: CharacterStyleId): `character.style.${CharacterStyleId}` {
  return `character.style.${id}`
}

function referenceOf(image: PickedImage | undefined): CharacterPromptReference | undefined {
  if (image === undefined) return undefined
  return { uploaded: image.uploaded, name: image.name, detail: image.detail }
}

function readUpload(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const value = reader.result
      const url = typeof value === 'string' ? value : ''
      if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(url)) resolve(url)
      else resolve(drawPng(url))
    }
    reader.onerror = () => { reject(reader.error ?? /* plain-error: readUpload constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('read failed')) }
    reader.readAsDataURL(file)
  })
}

function drawPng(src: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth || image.width
      canvas.height = image.naturalHeight || image.height
      const context = canvas.getContext('2d')
      if (context === null) {
        reject(/* plain-error: drawPng constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('read failed'))
        return
      }
      context.drawImage(image, 0, 0)
      resolve(canvas.toDataURL('image/png'))
    }
    image.onerror = () => { reject(/* plain-error: drawPng constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('read failed')) }
    image.src = src
  })
}

function takeDrop(event: DragEvent<HTMLElement>, onUpload: (file: File) => void) {
  event.preventDefault()
  const file = event.dataTransfer.files[0]
  if (file !== undefined) onUpload(file)
}

function ReferenceSlot({
  pickTitle, pickHint, image, openLabel, deleteLabel, onUpload, onClear, onOpen,
}: {
  pickTitle: string
  pickHint: string
  image: PickedImage | undefined
  openLabel: string
  deleteLabel: string
  onUpload: (file: File) => void
  onClear: () => void
  onOpen: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const filled = image !== undefined
  return <div className={css.slot} onDragOver={(event) => { event.preventDefault() }} onDrop={(event) => { takeDrop(event, onUpload) }}>
    <div className={filled ? css.slotFace : css.slotEmpty}>
      <button
        type="button"
        className={css.face}
        aria-label={filled ? openLabel : pickTitle}
        onClick={() => { if (filled) onOpen(); else input.current?.click() }}
      >
        {image === undefined
          ? <span className={css.slotEmptyCopy}>
            <span className={css.mark}><IconPlusOutlineRegular size={18} /></span>
            <span className={css.pickTitle}>{pickTitle}</span>
            <span className={css.hint}>{pickHint}</span>
          </span>
          : <img className={css.shot} src={image.image} alt={image.name} draggable={false} />}
      </button>
      {filled && <button
        type="button"
        className={css.slotClear}
        aria-label={deleteLabel}
        onClick={(event) => {
          event.stopPropagation()
          onClear()
        }}
      >
        <IconCloseOutlineRegular size={12} />
      </button>}
    </div>
    <input ref={input} className={css.file} type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file !== undefined) onUpload(file)
    }} />
  </div>
}
