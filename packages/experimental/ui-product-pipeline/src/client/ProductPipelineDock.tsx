import { useState } from 'react'
import type { InjectFace, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createProductPipelineStore } from './store.ts'
import { buildProductPipelineStartFields } from './request.ts'
import css from './ProductPipelineDock.module.css'

/** Injected browser operation used by the product-pipeline dock. */
export interface ProductPipelineDockInjected {
  start: (request: {
    relativePath: string
    workflowId: string
    onlyMain?: readonly string[]
    onlySlots?: readonly string[]
    retryMain?: boolean
  }) => Promise<void>
}

/** Product-pipeline dock props. */
export type ProductPipelineDockProps =
  PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createProductPipelineStore>>
  & InjectFace<ProductPipelineDockInjected>

/** Render the structured manual controls while product-pipeline mode is active. */
export function ProductPipelineDock({ useStore, actions, start }: ProductPipelineDockProps) {
  const active = useStore(state => state.active)
  const relativePath = useStore(state => state.relativePath)
  const workflowId = useStore(state => state.workflowId)
  const onlyMain = useStore(state => state.onlyMain)
  const onlySlots = useStore(state => state.onlySlots)
  const retryMain = useStore(state => state.retryMain)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  if (!active) return null

  const begin = async (): Promise<void> => {
    const resolvedPath = relativePath.trim()
    if (resolvedPath === '') {
      setError('请填写货号相对路径，例如：2026-08/sku-001')
      return
    }
    setStarting(true)
    try {
      await start(buildProductPipelineStartFields({
        relativePath: resolvedPath,
        workflowId,
        onlyMain,
        onlySlots,
        retryMain,
      }))
      setError(null)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setStarting(false)
    }
  }

  return (
    <form
      className={css.panel}
      aria-label="商品套图设置"
      onSubmit={(event) => {
        event.preventDefault()
        void begin()
      }}
    >
      <header className={css.header}>
        <div>
          <h2 className={css.title}>生成商品套图</h2>
          <p className={css.description}>填写货号文件夹后开始；生成完成后可直接打开输出目录。</p>
        </div>
        <span className={css.badge}>商品套图</span>
      </header>

      <div className={css.fields}>
        <label className={`${css.field} ${css.fieldWide}`}>
          <span className={css.label}>
            货号相对路径 <span className={css.required}>*</span>
            <span className={css.hint}>相对于已配置的原图根目录</span>
          </span>
          <input
            className={css.input}
            aria-label="货号相对路径"
            value={relativePath}
            placeholder="例如：2026-08/sku-001"
            autoComplete="off"
            onChange={(event) => { actions.setRelativePath(event.target.value) }}
          />
        </label>

        <label className={css.field}>
          <span className={css.label}>
            商品模板
            <span className={css.hint}>可选，留空使用默认帽子模板</span>
          </span>
          <input
            className={css.input}
            aria-label="商品模板"
            value={workflowId}
            placeholder="留空使用默认帽子模板"
            autoComplete="off"
            onChange={(event) => { actions.setWorkflowId(event.target.value) }}
          />
        </label>
      </div>

      <details className={css.advanced}>
        <summary className={css.advancedSummary}>高级重跑选项</summary>
        <div className={css.fields}>
          <label className={css.field}>
            <span className={css.label}>
              仅重跑主图
              <span className={css.hint}>用逗号分隔</span>
            </span>
            <input
              className={css.input}
              aria-label="仅重跑主图"
              value={onlyMain}
              placeholder="例如：main-1, main-2"
              autoComplete="off"
              onChange={(event) => { actions.setOnlyMain(event.target.value) }}
            />
          </label>
          <label className={css.field}>
            <span className={css.label}>
              仅重跑详情槽
              <span className={css.hint}>用逗号分隔</span>
            </span>
            <input
              className={css.input}
              aria-label="仅重跑详情槽"
              value={onlySlots}
              placeholder="例如：01, 04"
              autoComplete="off"
              onChange={(event) => { actions.setOnlySlots(event.target.value) }}
            />
          </label>
          <label className={`${css.checkbox} ${css.fieldWide}`}>
            <input
              type="checkbox"
              aria-label="重跑全部主图"
              checked={retryMain}
              onChange={(event) => { actions.setRetryMain(event.target.checked) }}
            />
            同时重跑全部主图
          </label>
        </div>
      </details>

      <footer className={css.footer}>
        {error !== null ? <p className={css.error} role="alert">{error}</p> : <span />}
        <button type="submit" className={css.submit} disabled={starting}>
          {starting ? '正在启动…' : '开始生成商品套图'}
        </button>
      </footer>
    </form>
  )
}
