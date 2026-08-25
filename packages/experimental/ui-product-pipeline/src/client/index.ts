/**
 * Experimental browser entry for product-pipeline background jobs.
 * @module @deepseek-ai/dsh-experimental-ui-product-pipeline/client
 */

import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { ClientContext, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import productPipelineRemote from '@deepseek-ai/dsh-experimental-product-pipeline/remote'
import { ProductPipelineChip } from './ProductPipelineChip.tsx'
import { ProductPipelineDock } from './ProductPipelineDock.tsx'
import { ProductPipelineJobNode } from './ProductPipelineJobNode.tsx'
import { productPipelineJobDefinition } from './product-pipeline-job-definition.ts'
import { createProductPipelineStore } from './store.ts'

/** Services required by the browser product-pipeline entry. */
export const inject = ['slots', 'remote', 'conversation', 'conversationEvents', 'sessions', 'workspaces', 'connection']

/**
 * Mount the experimental Remote and register conversation controls only for the
 * overlay that explicitly composes this package.
 * @param ctx - browser client context.
 */
export function apply(ctx: ClientContext): void {
  const connection = ctx.get('connection') as ConnectionHandle
  const store = createProductPipelineStore()
  ctx.remote.$mount(productPipelineRemote)
  ctx.effect(() => ctx.conversationEvents.register(productPipelineJobDefinition), 'ui-product-pipeline.jobNode')

  const start = async (
    sessionId: SessionId,
    request: {
      relativePath: string
      workflowId: string
      onlyMain?: readonly string[]
      onlySlots?: readonly string[]
      retryMain?: boolean
    },
  ): Promise<void> => {
    ctx.sessions.binding?.(sessionId)?.session.engage()
    const result = await ctx.remote.productPipeline.start({ sessionId, ...request })
    if (!result.ok) {
      throw new Error(result.error.code === 'invalid-request' ? result.error.message : '会话不存在')
    }
  }

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'product-pipeline',
    store,
    inject: (sessionId: SessionId) => ({
      registerSubmitInterceptor: (interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1]) =>
        ctx.conversation.registerSubmitInterceptor(sessionId, interceptor),
      start: (request: Parameters<typeof start>[1]) => start(sessionId, request),
    }),
  }, ProductPipelineChip))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'product-pipeline',
    order: 40,
    store,
    inject: (sessionId: SessionId) => ({
      start: (request: Parameters<typeof start>[1]) => start(sessionId, request),
    }),
  }, ProductPipelineDock))

  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'product-pipeline-job',
    inject: () => ({
      isLoopback: connection.isLoopback,
      hooks: { hostDescription: connection.hostDescription },
      openOutputFolder: (path: string) => ctx.workspaces.openPath(path),
      copyPath: async (path: string) => {
        if (navigator.clipboard?.writeText === undefined) {
          throw new Error('当前浏览器不支持复制路径')
        }
        await navigator.clipboard.writeText(path)
      },
    }),
  }, ProductPipelineJobNode))
}
