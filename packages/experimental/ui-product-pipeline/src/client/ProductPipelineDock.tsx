import { useEffect, useState } from 'react'
import type { InjectFace, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductPipelineCandidate } from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import type { createProductPipelineStore } from './store.ts'
import { productSetUserMessage } from './prompt.ts'
import css from './ProductPipelineDock.module.css'

/** Injected browser operations used by the product-pipeline folder picker. */
export interface ProductPipelineDockInjected {
  listCandidates: () => Promise<readonly ProductPipelineCandidate[]>
}

/** Product-pipeline dock props. */
export type ProductPipelineDockProps =
  PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createProductPipelineStore>>
  & InjectFace<ProductPipelineDockInjected>

/** List network-drive product folders and submit one as an ordinary user message. */
export function ProductPipelineDock({
  useStore, actions, listCandidates, inputActions,
}: ProductPipelineDockProps) {
  const active = useStore(state => state.active)
  const [candidates, setCandidates] = useState<readonly ProductPipelineCandidate[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!active) {
      setCandidates(null)
      setError(null)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    void listCandidates().then(
      (next) => {
        if (cancelled) return
        setCandidates(next)
        setLoading(false)
      },
      (reason: unknown) => {
        if (cancelled) return
        setCandidates([])
        setError(reason instanceof Error ? reason.message : String(reason))
        setLoading(false)
      },
    )
    return () => { cancelled = true }
  }, [active, listCandidates])

  if (!active) return null

  const select = (relativePath: string): void => {
    if (inputActions === undefined) {
      setError('当前会话不可提交消息')
      return
    }
    inputActions.setDraft(productSetUserMessage(relativePath))
    inputActions.submit()
    actions.setActive(false)
  }

  return (
    <section className={css.panel} aria-label="商品套图货号选择">
      <header className={css.header}>
        <div>
          <h2 className={css.title}>选择待生成货号</h2>
          <p className={css.description}>从网络盘原图根目录选择货号后，将自动发送「请制作商品套图：…」。</p>
        </div>
        <span className={css.badge}>商品套图</span>
      </header>

      {error !== null ? <p className={css.error} role="alert">{error}</p> : null}
      {loading ? <p className={css.description}>正在加载货号列表…</p> : null}
      {!loading && candidates !== null && candidates.length === 0 && error === null
        ? <p className={css.description}>未找到包含「原图」的货号文件夹。</p>
        : null}

      {candidates !== null && candidates.length > 0 ? (
        <ul className={css.fields} aria-label="待生成货号列表">
          {candidates.map(candidate => (
            <li key={candidate.relativePath} className={`${css.field} ${css.fieldWide}`}>
              <button
                type="button"
                className={css.submit}
                aria-label={`选择货号 ${candidate.relativePath}`}
                onClick={() => { select(candidate.relativePath) }}
              >
                <span>{candidate.relativePath}</span>
                <span className={css.hint}>
                  {candidate.hasPublishedOutput ? '已有输出' : '待生成'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <footer className={css.footer}>
        <span />
        <button type="button" className={css.submit} onClick={() => { actions.setActive(false) }}>
          关闭
        </button>
      </footer>
    </section>
  )
}
