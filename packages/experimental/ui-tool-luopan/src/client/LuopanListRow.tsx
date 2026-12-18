import { useEffect, useState } from 'react'
import { IconInspectOutlineRegular, ImageLightbox, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { logUiAction, uiActionTarget, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { luopanCardModel, type LuopanCardRow, type LuopanRankChange } from './list-card-model.ts'
import css from './LuopanListRow.module.css'

type LuopanListRowProps = ToolCallViewProps & PropsLocale<'luopan'> & {
  recordUiAction?: UiActionRecorder
}

/** One product row that has a durable main image ready for the lightbox. */
interface GalleryEntry {
  /** Row that owns the picture. */
  row: LuopanCardRow
  /** Durable attachment resolved for that row. */
  image: ImageAttachmentRef
  /** Alt / open-control label for the product title. */
  title: string
}

/** First physical line for the collapsed error summary. */
function firstLine(text: string): string {
  const newline = text.indexOf('\n')
  return newline === -1 ? text : text.slice(0, newline)
}

/** Localized rank token, or the empty-rank mark. */
function rankLabel(rank: number | undefined, t: LuopanListRowProps['t']): string {
  return rank === undefined ? t('rank.none') : `#${String(rank)}`
}

/** Localized signed delta; the climb is the card's primary number. */
function deltaLabel(change: LuopanRankChange, rankDelta: number | undefined, t: LuopanListRowProps['t']): string {
  switch (change) {
    case 'up': return t('delta.up', { delta: String(rankDelta ?? 0) })
    case 'down': return t('delta.down', { delta: String(rankDelta === undefined ? 0 : -rankDelta) })
    case 'new': return t('delta.new')
    case 'unchanged': return t('delta.unchanged')
  }
}

/** Display title used for alt text and the missing-title fallback. */
function rowTitle(row: LuopanCardRow): string {
  return row.title.length > 0 ? row.title : row.productId
}

/** Session-authorized thumbnail that opens the original in a lightbox. */
function ProductThumb({
  image, title, loadImage, t, onOpen,
}: {
  image: ImageAttachmentRef | undefined
  title: string
  loadImage: LuopanListRowProps['loadImage']
  t: LuopanListRowProps['t']
  onOpen: ((previewSrc: string) => void) | undefined
}) {
  const [src, setSrc] = useState<string | undefined>(
    image === undefined ? undefined : loadImage.peek?.(image, 'display'),
  )
  useEffect(() => {
    if (image === undefined) {
      setSrc(undefined)
      return
    }
    let cancelled = false
    void loadImage(image, 'display').then((url) => {
      if (!cancelled) setSrc(url)
    }, () => {
      // Leave the missing placeholder when the display read fails.
    })
    return () => { cancelled = true }
  }, [image, loadImage])
  if (image === undefined || src === undefined) {
    return <div className={css.thumbMissing}>{t('image.missing')}</div>
  }
  const alt = t('image.alt', { title })
  if (onOpen === undefined) {
    return <img className={css.thumb} src={src} alt={alt} />
  }
  return (
    <button
      type="button"
      className={css.thumbButton}
      title={t('image.open')}
      aria-label={t('image.openNamed', { title })}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onOpen(src)
      }}
    >
      <img className={css.thumb} src={src} alt={alt} draggable={false} />
    </button>
  )
}

/** One product row: thumbnail, title/shop, current, previous, signed delta. */
function ProductRow({
  row, loadImage, t, onOpen,
}: {
  row: LuopanCardRow
  loadImage: LuopanListRowProps['loadImage']
  t: LuopanListRowProps['t']
  onOpen: ((previewSrc: string) => void) | undefined
}) {
  const title = rowTitle(row)
  const name = row.url.length > 0
    ? <a className={css.nameLink} href={row.url} target="_blank" rel="noreferrer">{title}</a>
    : <span className={css.name}>{title}</span>
  return (
    <div className={css.item} data-change={row.change}>
      <ProductThumb image={row.image} title={title} loadImage={loadImage} t={t} onOpen={onOpen} />
      <div className={css.body}>
        {name}
        <span className={css.shop}>{[row.shop, row.category].filter(part => part.length > 0).join(' · ')}</span>
      </div>
      <span className={css.rank}>{rankLabel(row.rankCurrent, t)}</span>
      <span className={css.rank}>{rankLabel(row.rankPrevious, t)}</span>
      <span className={css.delta} data-change={row.change}>{deltaLabel(row.change, row.rankDelta, t)}</span>
    </div>
  )
}

/**
 * Original-image lightbox over the rows that carried a durable picture.
 * Opens on the display URL the tile already holds, then swaps to `original`
 * when that read lands — the same hand-off transcript galleries use.
 */
function ProductLightbox({
  gallery, index, previewSrc, loadImage, t, onClose, onMove,
}: {
  gallery: readonly GalleryEntry[]
  index: number
  /** Display URL the opener already resolved — keeps the dialog visible while original loads. */
  previewSrc: string
  loadImage: LuopanListRowProps['loadImage']
  t: LuopanListRowProps['t']
  onClose: () => void
  onMove: (next: number, previewSrc: string) => void
}) {
  const entry = gallery[index]
  const [src, setSrc] = useState(previewSrc)
  useEffect(() => {
    setSrc(previewSrc)
  }, [previewSrc, index])
  useEffect(() => {
    if (entry === undefined) return
    let cancelled = false
    const peeked = loadImage.peek?.(entry.image, 'original')
      ?? loadImage.peek?.(entry.image, 'display')
    if (peeked !== undefined) setSrc(peeked)
    void loadImage(entry.image, 'original').then((url) => {
      if (!cancelled) setSrc(url)
    }, () => {
      // Keep the tile's display URL when the original read fails.
      void loadImage(entry.image, 'display').then((url) => {
        if (!cancelled) setSrc(url)
      }, () => {
        // The opener already supplied previewSrc; leave it on screen.
      })
    })
    return () => { cancelled = true }
  }, [entry, loadImage])
  if (entry === undefined) return null
  const multi = gallery.length > 1
  return (
    <ImageLightbox
      src={src}
      alt={t('image.alt', { title: entry.title })}
      labels={{
        dialog: t('lightbox.dialog'),
        close: t('lightbox.close'),
        ...multi ? { prev: t('lightbox.prev'), next: t('lightbox.next') } : {},
      }}
      onClose={onClose}
      {...multi ? {
        onPrev: () => {
          const next = (index - 1 + gallery.length) % gallery.length
          const nextEntry = gallery[next]
          const nextSrc = nextEntry === undefined
            ? previewSrc
            : loadImage.peek?.(nextEntry.image, 'display')
              ?? loadImage.peek?.(nextEntry.image, 'original')
              ?? previewSrc
          onMove(next, nextSrc)
        },
        onNext: () => {
          const next = (index + 1) % gallery.length
          const nextEntry = gallery[next]
          const nextSrc = nextEntry === undefined
            ? previewSrc
            : loadImage.peek?.(nextEntry.image, 'display')
              ?? loadImage.peek?.(nextEntry.image, 'original')
              ?? previewSrc
          onMove(next, nextSrc)
        },
      } : {}}
    />
  )
}

/**
 * Render one `luopan_events` or `luopan_board` call as a per-row image list.
 * @param props - keyed toolview payload plus the luopan locale seat.
 * @returns the dedicated list card.
 */
export function LuopanListRow({ toolName, block, inspect, loadImage, recordUiAction, t }: LuopanListRowProps) {
  const model = luopanCardModel(block)
  const kind = model.list?.kind ?? (toolName === 'luopan_board' ? 'board' : 'events')
  const title = t(kind === 'board' ? 'row.board' : 'row.events')
  const status = model.state === 'running' ? t('row.running')
    : model.state === 'error' ? t('row.failed')
      : model.state === 'stopped' ? t('row.stopped')
        : null
  const summary = model.state === 'running' ? t('row.running')
    : model.state === 'error' && model.fallbackText !== null ? firstLine(model.fallbackText)
      : model.list?.label ?? (model.fallbackText !== null ? firstLine(model.fallbackText) : '')
  const showList = model.list !== null && model.state !== 'running'
  const gallery: GalleryEntry[] = showList && model.list !== null
    ? model.list.rows.flatMap((row): GalleryEntry[] => (
      row.image === undefined
        ? []
        : [{ row, image: row.image, title: rowTitle(row) }]
    ))
    : []
  const [lightbox, setLightbox] = useState<{ index: number; previewSrc: string } | null>(null)
  useEffect(() => {
    if (lightbox !== null && lightbox.index >= gallery.length) setLightbox(null)
  }, [gallery.length, lightbox])
  return (
    <div className={css.card} data-tool={toolName} data-state={model.state}>
      <div className={css.header}>
        {model.state === 'error' ? <StateDot state="error" /> : null}
        {model.state === 'stopped' ? <StateDot state="warning" /> : null}
        {status !== null ? <span className={css.visuallyHidden}>{status}</span> : null}
        <span className={css.title}>{title}</span>
        <span className={css.separator} aria-hidden />
        <span className={css.summary} data-error={model.state === 'error' || undefined}>{summary}</span>
        {inspect !== undefined ? (
          <button type="button" className={css.inspect} onClick={inspect}>
            <IconInspectOutlineRegular />
            {t('row.inspect')}
          </button>
        ) : null}
      </div>
      {showList && model.list !== null ? (
        <>
          <div className={css.columns} aria-hidden>
            <span />
            <span />
            <span>{t('col.current')}</span>
            <span>{t('col.previous')}</span>
            <span className={css.delta}>{t('col.delta')}</span>
          </div>
          {model.list.rows.length === 0
            ? <p className={css.empty}>{t('row.empty')}</p>
            : (
              <div className={css.list}>
                {model.list.rows.map((row) => {
                  const openIndex = row.image === undefined
                    ? -1
                    : gallery.findIndex(entry => (
                      entry.row.productId === row.productId && entry.row.scopeKey === row.scopeKey
                    ))
                  return (
                    <ProductRow
                      key={`${row.scopeKey}:${row.productId}`}
                      loadImage={loadImage}
                      row={row}
                      t={t}
                      onOpen={openIndex < 0
                        ? undefined
                        : (previewSrc) => {
                          logUiAction(recordUiAction, 'luopan', 'open', uiActionTarget(row.productId))
                          setLightbox({ index: openIndex, previewSrc })
                        }}
                    />
                  )
                })}
              </div>
            )}
        </>
      ) : null}
      {!showList && model.fallbackText !== null ? (
        <pre className={css.fallback} data-error={model.state === 'error' || undefined}>{model.fallbackText}</pre>
      ) : null}
      {lightbox !== null ? (
        <ProductLightbox
          gallery={gallery}
          index={lightbox.index}
          previewSrc={lightbox.previewSrc}
          loadImage={loadImage}
          t={t}
          onClose={() => { setLightbox(null) }}
          onMove={(index, previewSrc) => { setLightbox({ index, previewSrc }) }}
        />
      ) : null}
    </div>
  )
}
