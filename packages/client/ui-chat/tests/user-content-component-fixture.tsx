/** Production user content for component units; registry integration uses SlotTestRuntime. */
import { createElement, type ComponentProps } from 'react'
import type { PropsLocale, PropsRenderFactories, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UserTextInput } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createUserTextFixture } from '../../ui-conversation/tests/user-text-component-fixture.client.tsx'
import type { UserContentInput } from '../src/client/contract/slots.ts'
import { UserContent } from '../src/client/chat/UserContent.tsx'
import { UserAttachments } from '../src/client/chat/UserAttachments.tsx'
import type { UserAttachmentsOwnerProps } from '../src/client/contract/slots.ts'

/**
 * Bind real text parsing and business renderers for one component-test lifetime.
 * @param actions - reference operations supplied by the test's node-injection fixture.
 * @returns renderer accepting prepared content, the user-image Slot seat, and Chat locale.
 */
export function createUserContentFixture(actions?: Parameters<typeof createUserTextFixture>[0]) {
  const renderUserText = createUserTextFixture(actions)
  return (
    input: UserContentInput,
    renderSlot: PropsRenderSlots<'conversation.chat.user.images'>['renderSlot'],
    t: PropsLocale<'chat'>['t'],
  ) => {
    const renderFactory: PropsRenderFactories['renderFactorySlot'] = (name, owner) => {
      if (name === 'conversation.chat.user.attachments.default') {
        return createElement(UserAttachments, {
          ...owner as UserAttachmentsOwnerProps, renderSlot,
        } as ComponentProps<typeof UserAttachments>)
      }
      if (name !== 'conversation.user.text') throw new Error(`Unexpected user content Factory: ${name}`)
      return renderUserText(owner as UserTextInput)
    }
    const renderSlotChain: PropsRenderSlots<'conversation.chat.user.attachments'>['renderSlotChain'] =
      (_name, _owner, options) => options?.fallback ?? null
    return createElement(UserContent, {
      ...input, renderSlotChain, renderFactorySlot: renderFactory, t,
    } as ComponentProps<typeof UserContent>)
  }
}
