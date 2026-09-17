import { useEffect, useState } from 'react'
import { IconInspectOutline12, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { luopanCardModel, type LuopanCardRow, type LuopanRankChange } from './list-card-model.ts'
import css from './LuopanListRow.module.css'

type LuopanListRowProps = ToolCallViewProps & PropsLocale<'luopan'>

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

/** Session-authorized thumbnail that resolves through the chat node's loader. */
function ProductThumb({
  image, title, loadImage, t,
}: {
  image: ImageAttachmentRef | undefined
  title: string
  loadImage: LuopanListRowProps['loadImage']
  t: LuopanListRowProps['t']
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
    })
    return () => { cancelled = true }
  }, [image, loadImage])
  if (image === undefined || src === undefined) {
    return <div className={css.thumbMissing}>{t('image.missing')}</div>
  }
  return <img className={css.thumb} src={src} alt={t('image.alt', { title })} />
}

/** One product row: thumbnail, title/shop, current, previous, signed delta. */
function ProductRow({
  row, loadImage, t,
}: {
  row: LuopanCardRow
  loadImage: LuopanListRowProps['loadImage']
  t: LuopanListRowProps['t']
}) {
  const title = row.title.length > 0 ? row.title : row.productId
  const name = row.url.length > 0
    ? <a className={css.nameLink} href={row.url} target="_blank" rel="noreferrer">{title}</a>
    : <span className={css.name}>{title}</span>
  return (
    <div className={css.item} data-change={row.change}>
      <ProductThumb image={row.image} title={title} loadImage={loadImage} t={t} />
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
 * Render one `luopan_events` or `luopan_board` call as a per-row image list.
 * @param props - keyed toolview payload plus the luopan locale seat.
 * @returns the dedicated list card.
 */
export function LuopanListRow({ toolName, block, inspect, loadImage, t }: LuopanListRowProps) {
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
            <IconInspectOutline12 />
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
                {model.list.rows.map(row => (
                  <ProductRow key={`${row.scopeKey}:${row.productId}`} loadImage={loadImage} row={row} t={t} />
                ))}
              </div>
            )}
        </>
      ) : null}
      {!showList && model.fallbackText !== null ? (
        <pre className={css.fallback} data-error={model.state === 'error' || undefined}>{model.fallbackText}</pre>
      ) : null}
    </div>
  )
}
