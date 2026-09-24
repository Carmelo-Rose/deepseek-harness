/**
 * Auto model routing for the main Agent LLM over a replaceable `ModelRouter`
 * seam. Decisions stay in ModelSelection terms and are installed by the
 * consumer through the existing session model-selection machinery — this
 * package owns no request execution. The MVP provider is LiteLLM Auto Routing
 * via virtual-model passthrough (see `./litellm.ts`).
 *
 * @module @deepseek-ai/dsh-agent-model-router
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import z from '@deepseek-ai/schemastery'
import { LitellmModelRouter } from './litellm.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Auto model router for the main Agent LLM; registered only when this plugin is enabled. */
    modelRouter: ModelRouter
  }
}

/** One auto-routing query raised at the start of a user turn. */
export interface ModelRouteRequest {
  /** Session whose next user turn the routing decision applies to. */
  sessionId: SessionId
  /** The new user message's text parts joined with newlines; empty for attachment-only prompts. */
  promptText: string
  /** Whether the new user message carries image parts. */
  hasImages: boolean
  /** Whether the new user message carries file attachments. */
  hasFiles: boolean
}

/** One resolved routing decision, in ModelSelection terms. */
export interface ModelRouteDecision {
  /** Registered provider route serving the routed model. */
  provider: string
  /** Provider-owned model id; a LiteLLM virtual model when routed through LiteLLM. */
  model: string
  /** Adapter-owned reasoning effort, or the selected model's provider/default behavior when absent. */
  reasoningEffort?: ReasoningEffortId
  /** Router implementation that produced the decision (e.g. `litellm`). */
  router: string
  /** Router-local explanation of the decision, for observability logs only. */
  routeReason?: string
  /** Router-local complexity tier, for observability logs only; LiteLLM passes none. */
  routeTier?: string
}

/** Resolves the model for the main Agent LLM at the start of each user turn. */
export interface ModelRouter {
  /**
   * Resolve one routing decision.
   * @param request - the new user turn's routing query.
   * @returns the decision the consumer installs as the Session's next model selection.
   */
  route(request: ModelRouteRequest): Promise<ModelRouteDecision>
}

/** Composition entry of the auto model router; optional fields carry their schema defaults. */
export interface Config {
  /** Whether the `modelRouter` service is registered at all (default false). */
  enabled?: boolean
  /** Registered provider route whose adapter serves the LiteLLM proxy. */
  provider: string
  /** LiteLLM virtual model id (the proxy's auto-router model name). */
  model: string
  /** LiteLLM proxy root URL without a trailing slash, e.g. `http://litellm:4000`. */
  baseUrl: string
  /** Environment variable holding the LiteLLM proxy API key (default `LITELLM_API_KEY`). */
  apiKeyEnv?: string
  /** Per-route preflight timeout in milliseconds (default 3000). */
  timeoutMs?: number
  /** After one route failure, answer subsequent routes from this cooldown window by throwing (default 60000). */
  failureCooldownMs?: number
}

/** The composition entry with every default filled. */
export type ResolvedRouterConfig = ReturnType<typeof CONFIG_SCHEMA>

/** Composition fields the LiteLLM router cannot serve without. */
const REQUIRED_WHEN_ENABLED: readonly ('provider' | 'model' | 'baseUrl')[] = ['provider', 'model', 'baseUrl']

/** Schema of the auto model router's composition entry. */
export const CONFIG_SCHEMA = z.object({
  enabled: z.boolean().default(false),
  provider: z.string(),
  model: z.string(),
  baseUrl: z.string(),
  apiKeyEnv: z.string().default('LITELLM_API_KEY'),
  timeoutMs: z.number().step(1).min(1).default(3000),
  failureCooldownMs: z.number().step(1).min(0).default(60_000),
})

/**
 * Gate plugin: registers the LiteLLM router service only when enabled, so a
 * deployment that resolves the row without opting in keeps `ctx.modelRouter`
 * absent and every consumer keeps its current model resolution.
 */
export default class AgentModelRouter {
  static Config: z<Config> = CONFIG_SCHEMA

  /**
   * @param ctx - root context the router service mounts under.
   * @param config - validated composition entry.
   */
  constructor(ctx: Context, config: Config) {
    const resolved = CONFIG_SCHEMA(config)
    if (!resolved.enabled) return
    const missing = REQUIRED_WHEN_ENABLED.find(key => resolved[key].length === 0)
    if (missing !== undefined) {
      throw new Error(`agent-model-router: "${missing}" must be a non-empty string when enabled`)
    }
    ctx.plugin(LitellmModelRouter, resolved)
  }
}
