import { useState } from 'react'
import type { HostDescriptionSource } from '@deepseek-ai/dsh-client-connection/client'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductPipelineJobChatData } from './product-pipeline-job-definition.ts'
import css from './ProductPipelineJobNode.module.css'

/** Injected browser and Host operations used by one product-pipeline result card. */
export interface ProductPipelineJobNodeInjected {
  /** True only when the browser connects to its local Host. */
  isLoopback: boolean
  hooks: {
    /** Current Host capability description. */
    hostDescription: HostDescriptionSource
  }
  /** Open the Host-side output directory through the native path opener. */
  openOutputFolder: (path: string) => Promise<void>
  /** Copy a Host-side output path for remote or permission-limited sessions. */
  copyPath: (path: string) => Promise<void>
}

/** Product-pipeline job-node props. */
export type ProductPipelineJobNodeProps =
  PropsRuntime<'conversation.chat.node', 'product-pipeline-job'>
  & InjectFace<ProductPipelineJobNodeInjected>

/** Last path segments that identify a directory without forcing a long absolute path into the card. */
function outputLabel(path: string): string {
  const segments = path.replaceAll('\\', '/').split('/').filter(segment => segment !== '')
  return segments.slice(-3).join('/') || path
}

/** Human-facing status and corresponding card state. */
function statusOf(data: ProductPipelineJobChatData): {
  readonly state: 'running' | 'succeeded' | 'partial' | 'cancelled' | 'failed'
  readonly label: string
  readonly summary: string
} {
  if (data.status === 'running') {
    return { state: 'running', label: '正在生成', summary: '任务正在后台执行，完成后会显示输出目录。' }
  }
  if (data.status === 'cancelled') {
    return { state: 'cancelled', label: '已取消', summary: '任务已停止，未完成的内容不会显示为可用产物。' }
  }
  if (data.status === 'failed') {
    return { state: 'failed', label: '生成失败', summary: '未能完成商品套图生成，请查看错误信息后重试。' }
  }
  if ((data.failedSlotCount ?? 0) > 0) {
    return { state: 'partial', label: '部分完成', summary: '主要产物已输出，但有详情槽生成失败。' }
  }
  return { state: 'succeeded', label: '已完成', summary: '商品套图已生成，可直接打开输出文件夹。' }
}

/** Render one product-set job from its start/end session events. */
export function ProductPipelineJobNode({
  node, isLoopback, useHostDescription, openOutputFolder, copyPath,
}: ProductPipelineJobNodeProps) {
  const { data } = node
  const outputRoot = data.publishedRoot
  const reading = statusOf(data)
  const hostCanOpenPath = useHostDescription(description => description?.canOpenPath === true)
  const canOpenOutputFolder = isLoopback && hostCanOpenPath && outputRoot !== undefined
  const [opening, setOpening] = useState(false)
  const [copying, setCopying] = useState(false)
  const [copied, setCopied] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const openFolder = async (path: string): Promise<void> => {
    setOpening(true)
    setActionError(null)
    try {
      await openOutputFolder(path)
    } catch (reason: unknown) {
      setActionError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setOpening(false)
    }
  }

  const copyOutputPath = async (path: string): Promise<void> => {
    setCopying(true)
    setActionError(null)
    try {
      await copyPath(path)
      setCopied(true)
    } catch (reason: unknown) {
      setActionError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setCopying(false)
    }
  }

  return (
    <section className={css.card} data-product-pipeline-job={data.jobId} data-state={reading.state} aria-label="商品套图任务">
      <header className={css.header}>
        <span className={css.indicator} aria-hidden="true" />
        <strong className={css.title}>商品套图</strong>
        <span className={css.status}>{reading.label}</span>
      </header>
      <p className={css.summary}>{reading.summary}</p>

      <dl className={css.details}>
        <dt className={css.term}>货号路径</dt>
        <dd className={css.value} title={data.relativePath}>{data.relativePath}</dd>
        <dt className={css.term}>商品模板</dt>
        <dd className={css.value} title={data.workflowId}>{data.workflowId}</dd>
        {data.publishedRoot !== undefined && (
          <>
            <dt className={css.term}>输出目录</dt>
            <dd className={`${css.value} ${css.output}`} title={data.publishedRoot}>{outputLabel(data.publishedRoot)}</dd>
          </>
        )}
        {data.failedSlotCount !== undefined && data.failedSlotCount > 0 && (
          <>
            <dt className={css.term}>失败详情槽</dt>
            <dd className={css.value}>{data.failedSlotCount} 个</dd>
          </>
        )}
      </dl>

      {data.error !== undefined && <p className={css.error} role="alert">{data.error}</p>}

      {outputRoot !== undefined && (
        <div className={css.actions}>
          {canOpenOutputFolder && (
            <button type="button" className={css.primaryAction} disabled={opening} onClick={() => { void openFolder(outputRoot) }}>
              {opening ? '正在打开…' : '打开输出文件夹'}
            </button>
          )}
          <button type="button" className={css.secondaryAction} disabled={copying} onClick={() => { void copyOutputPath(outputRoot) }}>
            {copying ? '正在复制…' : copied ? '路径已复制' : '复制输出路径'}
          </button>
          {!canOpenOutputFolder && <span className={css.status}>当前会话无法直接打开本机文件夹</span>}
          {actionError !== null && <p className={css.actionError} role="alert">{actionError}</p>}
        </div>
      )}
    </section>
  )
}
