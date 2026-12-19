/**
 * Turn-scoped script-cut task Definition. Client-only and model-free: the task
 * comes from the presentation meta of a successful `script_cut` result in the
 * Turn, never from the closing prose.
 */
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/types'
import type { TurnTailOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { z } from 'zod'

/** The latest task a Turn's `script_cut` results named, with its workflow and result sequence. */
export interface ScriptCutTurnData {
  readonly taskId: string
  readonly seq: number
  readonly mode?: 'pick' | 'trim'
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationTurnDataMap {
    /** Latest script-cut task handled in this Turn. */
    scriptCut: ScriptCutTurnData
  }
}

interface ScriptCutTurnState {
  readonly turn: number
  readonly calls: ReadonlySet<string>
  readonly task?: ScriptCutTurnData
}

const metaSchema = z.object({ taskId: z.uuid(), action: z.string().optional(), mode: z.enum(['pick', 'trim']).optional() })

/** Turn-local accumulator of script-cut results; it publishes no view Node. */
export const scriptCutTurnDefinition: ConversationNodeDefinition<ScriptCutTurnState> = {
  kind: 'scriptCut', // the engine requires the published Turn data key to equal the kind
  match: (event) => {
    if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
    if (event.type === 'tool/call') return event.data.name === 'script_cut' ? { id: String(event.data.turn), role: 'update' } : null
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) return { id: String(event.data.turn), role: 'update' }
    return null
  },
  start: (_context, match) => {
    if (match.event.type !== 'turn/start') throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('scriptCut turn start requires turn/start')
    return { turn: match.event.data.turn, calls: new Set() }
  },
  update: (context, match) => {
    if (match.event.type === 'tool/call') return { ...context.state, calls: new Set([...context.state.calls, String(match.event.data.callId)]) }
    if (match.event.type !== 'tool/result' || match.event.data.message.isError === true) return context.state
    if (!context.state.calls.has(String(match.event.data.message.source.callId))) return context.state
    const meta = metaSchema.safeParse(match.event.data.meta)
    if (!meta.success) return context.state
    const previousMode = context.state.task?.taskId === meta.data.taskId ? context.state.task.mode : undefined
    const mode = meta.data.mode ?? (meta.data.action === 'trim' ? 'trim' : previousMode)
    return { ...context.state, task: { taskId: meta.data.taskId, seq: match.event.seq, ...(mode === undefined ? {} : { mode }) } }
  },
  buildLocationData: (context, scope, previous) => {
    if (scope !== 'turn' || context.state?.task === undefined) return null
    const { task, turn } = context.state
    if (previous?.kind === 'turn' && previous.turn === turn && previous.key === 'scriptCut' && previous.value === task) return previous
    return { kind: 'turn', turn, key: 'scriptCut', value: task }
  },
}

/**
 * Claim the turn tail when the Turn handled a script-cut task before its closing reply.
 * @param owner - closing Turn and sequence.
 * @returns the latest task id, or null for Turns without a settled script-cut result.
 */
export function taskForClosing(owner: TurnTailOwnerProps): string | null {
  const task = owner.turn.data.get('scriptCut')
  return task !== undefined && task.seq < owner.seq ? task.taskId : null
}
