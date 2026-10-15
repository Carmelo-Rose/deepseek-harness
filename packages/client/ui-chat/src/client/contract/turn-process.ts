import type { ChatNode } from './chat-nodes.ts'

/** Current process range and finalized answer boundary derived from one Turn. */
export interface TurnProcessSpec {
  readonly turn: number
  /** Stable control-node anchor source, including currently ineligible evidence. */
  readonly controlAnchorSeq: number
  readonly processStartSeq: number
  readonly answerAnchorSeq: number | null
  readonly answerStep: number | null
  readonly inlineReasoning: boolean
  /** Reply-bearing durable Assistant messages before the final answer. */
  readonly messageCount: number
  /** Durable non-subagent Tool calls recorded by this Turn. */
  readonly toolCallCount: number
  /** Tool calls whose configured name identifies a subagent delegation. */
  readonly subagentCount: number
  /** Active rate-limit recovery, cleared when the provider returns visible progress or the Turn ends. */
  readonly rateLimitRetry?: { readonly retry: number; readonly phase: 'waiting' | 'requesting' }
}

const TURN_PROCESS_INDEPENDENT_KIND_LIST = [
  'system-prompt',
  'user',
  'steering',
  'turn-trigger',
  'turn-process',
  'turn-error',
  'turn-max-tokens',
  'turn-tail',
] as const satisfies readonly ChatNode['kind'][]

/** Chat Node kinds that remain independent of a Turn's process disclosure. */
export const TURN_PROCESS_INDEPENDENT_KINDS: ReadonlySet<string> = new Set(
  TURN_PROCESS_INDEPENDENT_KIND_LIST,
)

/**
 * Tool-call wire names whose Chat row carries the Turn's reusable product
 * output — a copyable prompt plus its "use this to generate" handoff pinned
 * under the row, or a human-facing board/list card. The row renders outside
 * the process disclosure and adds no Tool-call count, so its product surface
 * stays reachable while the process is folded. Parallels
 * {@link isSubagentDelegationTool}: this layer already keys a few behaviours
 * off known wire tool names.
 */
export const PROCESS_INDEPENDENT_TOOL_NAMES: ReadonlySet<string> = new Set([
  'image_to_prompt',
  'video_to_prompt',
  'luopan_events',
  'luopan_board',
])

/**
 * Whether a Chat Node renders independently of its Turn's process disclosure:
 * an always-independent kind ({@link TURN_PROCESS_INDEPENDENT_KINDS}), or a
 * `tool-call` for a tool in {@link PROCESS_INDEPENDENT_TOOL_NAMES}.
 * @param node - the final Chat Node.
 * @returns whether the Node stays outside the process fold.
 */
export function isTurnProcessIndependent(node: ChatNode): boolean {
  if (TURN_PROCESS_INDEPENDENT_KINDS.has(node.kind)) return true
  if (node.kind !== 'tool-call') return false
  const root = node.data.root
  return PROCESS_INDEPENDENT_TOOL_NAMES.has('kind' in root ? root.call?.name ?? '' : root.name)
}

/**
 * Compare immutable Turn-process specifications by their published fields.
 * @param left - previous specification.
 * @param right - next specification.
 * @returns whether both values describe the same process presentation.
 */
export function sameTurnProcessSpec(left: TurnProcessSpec, right: TurnProcessSpec): boolean {
  return left.turn === right.turn
    && left.controlAnchorSeq === right.controlAnchorSeq
    && left.processStartSeq === right.processStartSeq
    && left.answerAnchorSeq === right.answerAnchorSeq
    && left.answerStep === right.answerStep
    && left.inlineReasoning === right.inlineReasoning
    && left.messageCount === right.messageCount
    && left.toolCallCount === right.toolCallCount
    && left.subagentCount === right.subagentCount
    && left.rateLimitRetry?.retry === right.rateLimitRetry?.retry
    && left.rateLimitRetry?.phase === right.rateLimitRetry?.phase
}

/**
 * Recognize the shipped subagent delegation name and its configured variants.
 * Control tools use distinct names such as `send_message` and `list_agents`.
 * @param name - durable Tool-call name.
 * @returns whether the call creates or forks a subagent.
 */
export function isSubagentDelegationTool(name: string): boolean {
  return name === 'subagent' || name.startsWith('subagent_')
}

/**
 * Keep live, stopped, and failed Turns open.
 * @param node - Node carrying the owning Turn.
 * @returns whether whole-Turn collapse is unavailable.
 */
export function turnProcessAlwaysOpen(node: ChatNode | undefined): boolean {
  const location = node?.location
  if (location?.kind !== 'turn' && location?.kind !== 'step') return false
  const reason = location.turn.end?.data.reason.kind
  return location.turn.status === 'open' || reason === 'aborted' || reason === 'error'
}
