import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, IconLayersOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Image2LayerSplit, Image2LayerTask, Image2SplitId } from '@deepseek-ai/dsh-image2-mode/types'
import { Image2LayerResult } from './Image2Layers.tsx'
import { readImage } from './meta.ts'
import layout from './Image2Layers.module.css'
import css from './Image2LayerNode.module.css'

type LayerState = Image2LayerTask | Image2LayerSplit

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One split from acceptance through its final result. */
    'image2-layers': LayerState
  }
}

function layersOf({ type, data }: { readonly type: string; readonly data: unknown }): LayerState | undefined {
  if (type !== 'image2/layers' && type !== 'image2/layer-task') return undefined
  if (typeof data !== 'object' || data === null || !('source' in data) || !('splitId' in data)
    || typeof data.splitId !== 'string' || !data.splitId) return undefined
  const source = readImage(data.source)
  if (!source) return undefined
  const splitId = data.splitId as Image2SplitId
  const attempt = 'attempt' in data ? data.attempt : undefined
  if (attempt !== undefined && (typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1)) return undefined
  if (type === 'image2/layers') {
    if (!('layers' in data) || !Array.isArray(data.layers) || !data.layers.length
      || !('provider' in data) || (data.provider !== 'grsai' && data.provider !== 'google')) return undefined
    const layers = data.layers.map(readImage)
    if (!layers.every(layer => layer !== undefined)) return undefined
    return { splitId, source, layers, provider: data.provider, ...attempt === undefined ? {} : { attempt } }
  }
  if (attempt === undefined || !('status' in data)
    || (data.status !== 'running' && data.status !== 'failed' && data.status !== 'interrupted')) return undefined
  return {
    splitId, source, attempt, status: data.status,
    ...'message' in data && typeof data.message === 'string' ? { message: data.message } : {},
  }
}

/** Legacy stacks stand alone. New attempts share their first start's location. */
export const image2LayersDefinition: ConversationNodeDefinition<LayerState> = {
  kind: 'image2-layers',
  target: 'chat',
  match: (event) => {
    const data = layersOf(event)
    if (!data) return null
    const start = 'layers' in data ? data.attempt === undefined : data.attempt === 1 && data.status === 'running'
    return { id: String(data.splitId), role: start ? 'start' : 'update' }
  },
  start: (_context, match) => {
    const data = layersOf(match.event)
    if (!data) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2-layers: missing layer task or result')
    return data
  },
  update: ({ state }, match) => {
    const next = layersOf(match.event)
    if (!next || 'layers' in state || (next.attempt ?? 0) < state.attempt) return state
    return next
  },
  buildViewNode: (context) => {
    const first = context.start ?? context.matches[0]
    const last = context.matches.at(-1)
    const stack = context.state ?? (last === undefined ? undefined : layersOf(last.event))
    if (first === undefined || stack === undefined) return null
    return {
      key: context.key,
      kind: 'image2-layers',
      id: context.id,
      target: 'chat',
      anchorSeq: first.event.seq,
      location: first.location,
      visibility: 'visible',
      data: stack,
    }
  },
}

type LayerNodeProps = PropsRuntime<'conversation.chat.node', 'image2-layers'> & PropsLocale<'image2'> & InjectFace<{
  readonly loadImage: (image: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  readonly retryLayerSplit: (task: Image2LayerTask) => Promise<void>
  readonly consumeLayerReveal: (id: Image2SplitId) => boolean
  hooks: {
    connectionState: ObservableSnapshot<string | undefined>
    layerReveal: ObservableSnapshot<Image2SplitId | null>
  }
}>

function Attempt({ task, loadImage, retryLayerSplit, useConnectionState, t }: LayerNodeProps & { task: Image2LayerTask }) {
  const [url, setUrl] = useState<string>()
  const [previewFailed, setPreviewFailed] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [error, setError] = useState<string>()
  const offline = useConnectionState(state => state === 'disconnected' || state === 'connecting' || state === 'restarting')
  useEffect(() => {
    let live = true
    if (!offline) {
      setPreviewFailed(false)
      void loadImage(task.source, 'display').then(
        (value) => { if (live) setUrl(value) },
        () => { if (live) setPreviewFailed(true) },
      )
    }
    return () => { live = false }
  }, [task.source, loadImage, offline])
  const retry = useCallback(async (): Promise<void> => {
    setRetrying(true)
    setError(undefined)
    try {
      await retryLayerSplit(task)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('layers.failed'))
    } finally {
      setRetrying(false)
    }
  }, [retryLayerSplit, t, task])
  const onRetry = useCallback((): void => { void retry() }, [retry])
  const running = task.status === 'running' || retrying
  let label: string
  if (offline) label = t('layers.syncing')
  else if (running) label = t('layers.pending')
  else if (task.status === 'interrupted') label = t('layers.interrupted')
  else label = t('layers.failed')
  const processing = running && !offline
  const { width, height } = task.source
  const ratio = width / height
  return (
    <div className={layout.frame} data-image2-layers={task.splitId} data-state={task.status}>
      <div className={css.card} data-processing={processing}>
        <div className={css.stack}>
          <div className={css.preview}>
            {url && !previewFailed && (
              <div className={css.artwork} style={{ width: `${Math.min(1, ratio) * 100}%`, aspectRatio: String(ratio) }}>
                <img src={url} alt={t('layers.original')} onError={() => { setPreviewFailed(true) }} />
                {processing && <span className={css.scan} aria-hidden="true" />}
              </div>
            )}
            {previewFailed && <span>{t('layers.previewFailed')}</span>}
          </div>
        </div>
        <div className={css.panel}>
          <div className={css.heading} role="status" data-error={!running && !offline}>
            <IconLayersOutlineRegular size={18} />
            {label}
          </div>
          {processing && <>
            <div className={css.track} role="progressbar" aria-label={label} />
            <div className={css.hint}>{t('layers.waitHint')}</div>
          </>}
          {!running && !offline && <>
            {(error || task.message) && <div role="alert" className={css.message}>{error ?? task.message}</div>}
            <Button size="sm" variant="ghost" onClick={onRetry}>{t('layers.retry')}</Button>
          </>}
        </div>
      </div>
    </div>
  )
}

/**
 * Show the original during a split and replace the attempt in place on success.
 * @param props - projected task and session-bound actions.
 * @returns the current layer card.
 */
export function Image2LayerNode(props: LayerNodeProps) {
  const data = props.node.data
  const target = useRef<HTMLDivElement>(null)
  const reveal = props.useLayerReveal(id => id === data.splitId)
  const { consumeLayerReveal } = props
  useEffect(() => {
    if (!reveal) return
    const frame = requestAnimationFrame(() => {
      if (target.current && consumeLayerReveal(data.splitId)) {
        target.current.scrollIntoView({ block: 'center', behavior: 'instant' })
      }
    })
    return () => { cancelAnimationFrame(frame) }
  }, [reveal, data.splitId, consumeLayerReveal])
  return (
    <div className={css.task} ref={target}>
      {'layers' in data
        ? <Image2LayerResult stack={data} loadImage={props.loadImage} t={props.t} />
        : <Attempt key={`${data.splitId}:${data.attempt}`} {...props} task={data} />}
    </div>
  )
}
