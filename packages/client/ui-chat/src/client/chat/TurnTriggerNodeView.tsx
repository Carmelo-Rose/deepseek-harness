/** Recorded Turn triggers and compact manual-continuation receipts. */
import { useId, useState, useSyncExternalStore, type ComponentType } from 'react'
import {
  IconAgentPresetOutlineRegular, IconClockOutlineRegular, IconBranchOutlineRegular,
  IconChevronDownOutlineRegular, IconContextInjectionOutlineRegular, IconCordisPluginOutlineRegular,
  IconGoalOutlineRegular, IconGlobeOutlineRegular, IconPaperPlaneOutlineRegular, IconQueueOutlineRegular,
  IconUsersOutlineRegular, IconPlayOutlineRegular, type IconProps,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import { formatMessageClock } from './message-chrome.ts'
import { NoticeBody } from './ContextBody.tsx'
import { turnTriggerDetails, type TurnTriggerIcon } from './turn-trigger.ts'
import css from './TurnTriggerNodeView.module.css'

const TRIGGER_ICONS: Record<TurnTriggerIcon, ComponentType<IconProps>> = {
  continue: IconPlayOutlineRegular,
  request: IconContextInjectionOutlineRegular,
  goal: IconGoalOutlineRegular,
  agent: IconPaperPlaneOutlineRegular,
  team: IconAgentPresetOutlineRegular,
  subagent: IconUsersOutlineRegular,
  github: IconBranchOutlineRegular,
  webhook: IconGlobeOutlineRegular,
  schedule: IconClockOutlineRegular,
  job: IconQueueOutlineRegular,
  plugin: IconCordisPluginOutlineRegular,
}

/** Live gateway-member lock. Absent means an unlocked client. */
interface MemberLock {
  readonly getSnapshot: () => boolean
  readonly subscribe: (listener: () => void) => () => void
}

function subscribeNothing(): () => void {
  return () => undefined
}

function readUnlocked(): boolean {
  return false
}

function useMember(lock: MemberLock | undefined): boolean {
  return useSyncExternalStore(
    lock === undefined ? subscribeNothing : lock.subscribe,
    lock === undefined ? readUnlocked : lock.getSnapshot,
    readUnlocked,
  )
}

/** Render recorded trigger attribution above the whole-Turn disclosure. */
export function TurnTriggerNodeView({
  node, t, memberLock,
}: Pick<ChatNodeViewProps<'turn-trigger'>, 'node' | 't'> & {
  memberLock?: MemberLock
}) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const member = useMember(memberLock)
  const details = turnTriggerDetails(node.data, member)
  const TriggerIcon = TRIGGER_ICONS[details.icon]
  if (details.compact) return (
    <div className={css.continuation} data-generation-continuation>
      <span className={css.icon} aria-hidden><TriggerIcon size={14} /></span>
      <span>{t(details.title)}</span>
    </div>
  )
  const date = new Date(node.data.time)
  const time = formatMessageClock(node.data.time, t)
  return (
    <section className={css.root} data-turn-trigger>
      <button className={css.header} type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => { setOpen(!open) }}>
        <span className={css.icon} aria-hidden><TriggerIcon size={14} /></span>
        <span className={css.title}>{t(details.title)}</span>
        <time className={css.time} dateTime={date.toISOString()}>{time}</time>
        <IconChevronDownOutlineRegular size={12} className={open ? css.openChevron : css.chevron} />
      </button>
      {open && <div id={bodyId} className={css.body}>
        <p className={css.explanation}>{t('message.trigger.explanation')}</p>
        <div className={css.content}><NoticeBody content={node.data.content} source={node.data.source} t={t} /></div>
      </div>}
    </section>
  )
}
