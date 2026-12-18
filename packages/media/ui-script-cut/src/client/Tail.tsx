/** Review entry under the closing reply of a Turn that handled a script-cut task. */
import { Button, IconVideoPromptOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { taskForClosing } from './turn.ts'

/** Sidebar navigation projected for the turn tail. */
export interface TailInjected { openReview: (id: string) => void }
type Props = PropsRuntime<'conversation.chat.turnTail'> & InjectFace<TailInjected> & PropsLocale<'scriptCut'>
/**
 * Reopen the review without expanding the Turn's collapsed tool calls.
 * @param props - closing Turn, sidebar navigation and localized copy.
 * @returns the Open action for a pick task, or null for a trim task or a Turn that handled no task.
 */
export function Tail(props: Props) {
  const taskId = taskForClosing(props)
  if (taskId === null || props.turn.data.get('scriptCut')?.mode === 'trim') return null
  return <div data-script-cut-tail>
    <Button size="sm" variant="outline" icon={<IconVideoPromptOutlineRegular size={16} />} onClick={() => { props.openReview(taskId) }}>{props.t('open')}</Button>
  </div>
}
