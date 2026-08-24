import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductPipelineJobChatData } from './product-pipeline-job-definition.ts'

/** Product-pipeline job-node props. */
export type ProductPipelineJobNodeProps = PropsRuntime<'conversation.chat.node'> & {
  readonly node: { readonly data: ProductPipelineJobChatData }
}

/** Render one product-set job from its start/end session events. */
export function ProductPipelineJobNode({ node }: ProductPipelineJobNodeProps) {
  const { data } = node
  const summary = data.status === 'running'
    ? '任务正在后台执行'
    : data.status === 'succeeded'
      ? '任务完成'
      : data.status === 'cancelled'
        ? '任务已取消'
        : '任务失败'

  return (
    <section aria-label="商品套图任务">
      <strong>商品套图：{summary}</strong>
      <p>路径：{data.relativePath}</p>
      <p>模板：{data.workflowId}</p>
      {data.publishedRoot !== undefined && <p>输出：{data.publishedRoot}</p>}
      {data.failedSlotCount !== undefined && data.failedSlotCount > 0 && <p>失败槽：{data.failedSlotCount}</p>}
      {data.error !== undefined && <p role="alert">{data.error}</p>}
    </section>
  )
}
