/**
 * LiteLLM Auto Routing adapter: virtual-model passthrough with a per-route
 * preflight. LiteLLM's complexity router is a virtual model in the proxy
 * (for example `smart-router` backed by `auto_router/complexity_router`) that
 * classifies every chat-completions request inside the proxy, so this
 * adapter's decision is the stable provider/virtual-model route and the
 * per-request tier choice stays opaque to the harness. The preflight proves
 * the proxy is reachable and lists the virtual model; any failure trips a
 * cooldown so a down proxy answers later routes immediately, letting the
 * consumer fall back to the deployment default model without waiting out the
 * timeout each turn.
 *
 * @module @deepseek-ai/dsh-agent-model-router/litellm
 */

import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { ModelRouteDecision, ModelRouteRequest, ModelRouter, ResolvedRouterConfig } from './index.ts'

/** Router label stamped on every decision this adapter produces. */
const ROUTER = 'litellm'

/** Route reason explaining that the tier choice is delegated to the proxy. */
const ROUTE_REASON = 'virtual-model'

/**
 * The LiteLLM router service (`ctx.modelRouter`). Requests carry no routing
 * signal in the MVP: the decision is the configured virtual route, and every
 * request field stays available for future routers that classify in-harness.
 */
export class LitellmModelRouter extends Service implements ModelRouter {
  /** Reject routes until this timestamp after the last preflight failure. */
  private cooldownUntil = 0

  /**
   * @param ctx - root context owning the service registration.
   * @param config - composition entry with every default filled; `enabled` is true here.
   */
  constructor(ctx: Context, private readonly config: ResolvedRouterConfig) {
    super(ctx, 'modelRouter')
  }

  /**
   * Resolve the configured virtual route after one reachability preflight.
   * @param _request - the new user turn's routing query; unused by this adapter.
   * @returns the provider/virtual-model selection, with the tier delegated to the proxy.
   */
  async route(_request: ModelRouteRequest): Promise<ModelRouteDecision> {
    if (Date.now() < this.cooldownUntil) {
      throw new Error('agent-model-router: litellm is in failure cooldown after an earlier route failure')
    }
    try {
      await this.preflight()
    } catch (error: unknown) {
      this.cooldownUntil = Date.now() + this.config.failureCooldownMs
      throw error
    }
    return {
      provider: this.config.provider,
      model: this.config.model,
      router: ROUTER,
      routeReason: ROUTE_REASON,
    }
  }

  /**
   * Prove the proxy answers and lists the configured virtual model.
   * @returns fulfillment after the model list names the virtual model.
   */
  private async preflight(): Promise<void> {
    const apiKey = process.env[this.config.apiKeyEnv]
    let response: Response
    try {
      response = await fetch(`${this.config.baseUrl}/v1/models`, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          ...apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` },
        },
        signal: AbortSignal.timeout(this.config.timeoutMs),
      })
    } catch (error: unknown) {
      throw new Error(`agent-model-router: litellm preflight could not reach ${this.config.baseUrl}: ${errorChain(error)}`)
    }
    if (!response.ok) {
      throw new Error(`agent-model-router: litellm preflight answered HTTP ${String(response.status)}`)
    }
    const body: unknown = await response.json()
    const listed = typeof body === 'object' && body !== null
      && Array.isArray((body as { data?: unknown }).data)
      && (body as { data: unknown[] }).data.some(
        item => typeof item === 'object' && item !== null
          && (item as { id?: unknown }).id === this.config.model,
      )
    if (!listed) {
      throw new Error(`agent-model-router: litellm model list does not include "${this.config.model}"`)
    }
  }
}
