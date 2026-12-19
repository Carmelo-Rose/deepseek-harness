/** User-pinned composer shortcuts with overflow activation of the original chip. */
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComposerToolOwnerProps } from '../contract/slots.ts'
import type { ComposerTool } from '../contract/composer-tools.ts'
import type { ToolPreferencesSnapshot } from '../contract/composer-tools.ts'
import { observeToolShortcuts } from './tool-shortcuts-layout.ts'
import css from './ComposerTools.module.css'

/** Shortcut membership, mounted tool roster, and current mode supplied by the owner. */
export interface ComposerToolsInjected {
  hooks: {
    tools: ObservableSnapshot<readonly ComposerTool[]>
    preference: ObservableSnapshot<ToolPreferencesSnapshot>
    toolFocus: ObservableSnapshot<string | null>
  }
}

type RenderTools = PropsRenderSlots<'conversation.input.left'>['renderSlot']
type Activations = Map<string, () => void>

function ToolEntry({ id, renderSlot, pickAttachments, activations, pinned, focused }: {
  id: string
  renderSlot: RenderTools
  pickAttachments: ComposerToolOwnerProps['pickAttachments']
  activations: Activations
  pinned: boolean
  focused: boolean
}) {
  const registerActivation = useCallback((activate: () => void) => {
    activations.set(id, activate)
    return () => { if (activations.get(id) === activate) activations.delete(id) }
  }, [activations, id])
  return <div className={css.entry} data-tool-id={id} data-pinned={pinned} data-focused={focused}>
    {renderSlot('conversation.input.left', { pickAttachments, registerActivation }, { only: id })}
  </div>
}

/**
 * Render each tool once, retaining its state while its shortcut is hidden.
 * @param props - scoped tool render authority, original picker gesture, and live preferences.
 * @returns one shortcut row and its portalled More menu.
 */
export function ComposerTools({ renderSlot, pickAttachments, useTools, usePreference, useToolFocus, t }:
  PropsRuntime<'conversation.input.tools'> & PropsRenderSlots<'conversation.input.left'>
  & PropsLocale<'conversation'> & InjectFace<ComposerToolsInjected>) {
  const tools = useTools(value => value)
  const preference = usePreference(value => value)
  const focusedId = useToolFocus(value => value)
  const row = useRef<HTMLDivElement>(null)
  const activations = useRef<Activations>(new Map())
  const [visible, setVisible] = useState<readonly string[]>([])
  const [open, setOpen] = useState(false)
  const presence = tools.filter(tool => tool.focusedOnly !== true || tool.id === focusedId)
  useLayoutEffect(() => {
    if (row.current === null) return
    return observeToolShortcuts(row.current, (ids) => {
      if (ids.length === presence.length) setOpen(false)
      setVisible(previous => previous.length === ids.length && previous.every((id, index) => id === ids[index]) ? previous : ids)
    })
  }, [tools, preference.ids, focusedId, presence.length])
  const remaining = tools.filter(tool => tool.focusedOnly !== true && !visible.includes(tool.id))
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const selectTool = useCallback((id: string) => {
    setOpen(false)
    const activate = activations.current.get(id)
    if (activate === undefined) throw /* plain-error: ComposerTools throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Composer shortcut has no activation: ${id}`)
    activate()
  }, [])
  return <div ref={row} className={css.row} data-composer-shortcuts data-focused={focusedId !== null}>
    {presence.map(tool => <ToolEntry key={tool.id} id={tool.id} renderSlot={renderSlot}
      pickAttachments={pickAttachments} activations={activations.current}
      pinned={preference.ids.includes(tool.id)} focused={focusedId === tool.id} />)}
    <span className={css.more} data-tools-more>
      <Menu open={open && remaining.length > 0} portal side="top"
        items={remaining.map(tool => ({
          id: tool.id,
          label: tool.label,
          ...(tool.tag === undefined ? {} : { tag: tool.tag }),
        }))}
        onClose={closeMenu}
        onSelect={selectTool}
        anchor={<button type="button" className={css.trigger} aria-haspopup="menu" aria-expanded={open && remaining.length > 0}
          onMouseDown={(event) => { event.preventDefault() }} onClick={() => { setOpen(value => !value) }}>
          {t('shortcuts.more')}
        </button>} />
    </span>
  </div>
}
