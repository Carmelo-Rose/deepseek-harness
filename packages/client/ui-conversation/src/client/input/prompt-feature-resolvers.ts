/**
 * Prompt-tool-feature resolvers: let composer-tool plugins opt ordinary,
 * unfocused Sends into a registered host `toolFeature` without coupling the
 * conversation core to domain heuristics.
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerAttachment } from '../contract/slots.ts'

/** Snapshot of an ordinary, unfocused Send handed to prompt-tool-feature resolvers. */
export interface PromptToolFeatureResolveInput {
  /** Session submitting this message. */
  readonly sessionId: SessionId
  /** Serialized prompt text after reference expansion. */
  readonly text: string
  /** Pre-serialization clipboard projection of the draft. */
  readonly draftText: string
  /** Resolved draft attachments captured for this Send attempt. */
  readonly attachments: readonly ComposerAttachment[]
}

/**
 * Inspect an ordinary, unfocused Send and return the host `toolFeature` it
 * intends, or `undefined` when this resolver does not claim it.
 */
export type PromptToolFeatureResolver = (input: PromptToolFeatureResolveInput) => string | undefined

/** Registry face plugins reach through `ctx.conversation.registerPromptToolFeatureResolver`. */
export interface PromptToolFeatureResolverRegistry {
  /**
   * Register one synchronous resolver for ordinary unfocused Sends.
   * @param resolver - predicate returning a host `toolFeature` or `undefined`.
   * @returns disposer that removes this resolver.
   */
  register(resolver: PromptToolFeatureResolver): () => void
  /**
   * Consult all registered resolvers. Returns the feature when every claiming
   * resolver agrees on one nonempty feature, or `undefined` on zero or
   * conflicting claims.
   * @param input - captured text and draft attachments of the Send attempt.
   * @returns the unambiguous host `toolFeature`, or `undefined`.
   */
  resolve(input: PromptToolFeatureResolveInput): string | undefined
}

/** Root-scoped registry of prompt-tool-feature resolvers. */
export class ComposerPromptToolFeatureResolverRegistry implements PromptToolFeatureResolverRegistry {
  private readonly resolvers = new Set<PromptToolFeatureResolver>()

  /** @inheritdoc */
  register(resolver: PromptToolFeatureResolver): () => void {
    this.resolvers.add(resolver)
    return () => {
      this.resolvers.delete(resolver)
    }
  }

  /** @inheritdoc */
  resolve(input: PromptToolFeatureResolveInput): string | undefined {
    let selected: string | undefined
    for (const resolver of this.resolvers) {
      const feature = resolver(input)
      if (feature === undefined || feature === '') continue
      if (selected !== undefined && selected !== feature) return undefined
      selected = feature
    }
    return selected
  }
}
