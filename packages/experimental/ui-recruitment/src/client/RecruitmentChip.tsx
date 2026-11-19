/**
 * Composer `conversation.input.left` mode chip giving HR zero-prompt access
 * to job rubric creation, multi-format resume screening, and Excel exports.
 * @module @deepseek-ai/dsh-ui-recruitment/client/RecruitmentChip
 */

import { useCallback, useEffect, useState } from 'react'
import { IconFunnelOutlineRegular, Menu, ModeChip, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { RECRUITMENT_TOOL_ID } from './constants.ts'

type TemplateKind = 'match' | 'rubric' | 'export'

/** Browser callbacks and reactive stores consumed by {@link RecruitmentChip}. */
export interface RecruitmentChipInjected {
  /** Take or release composer tool focus for this entry. */
  setFocus: (id: string | null) => void
  /** Set the focused mode's composer placeholder. */
  setPlaceholder: (text: string | null) => void
  /** Validate submissions made while recruitment mode holds focus. */
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  hooks: {
    /** Current focused composer tool id, or `null`. */
    toolFocus: ObservableSnapshot<string | null>
    /** Ordered composer tool roster. */
    toolRoster: ObservableSnapshot<readonly ComposerTool[]>
  }
}

/** Derived component props for {@link RecruitmentChip}. */
export type RecruitmentChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<RecruitmentChipInjected>
  & PropsLocale<'recruitment'>

/**
 * Composer mode chip for HR job rubric setup and batch resume screening.
 * @param props - slot runtime, injected composer focus/interceptor callbacks, and localized `t`.
 * @returns rendered mode chip or `null` when another mode holds composer focus.
 */
export function RecruitmentChip({
  inputActions,
  useInput,
  useToolFocus,
  setFocus,
  setPlaceholder,
  registerSubmitInterceptor,
  registerActivation,
  t,
}: RecruitmentChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === RECRUITMENT_TOOL_ID
  const draft = useInput(state => state.draft)
  const [menuOpen, setMenuOpen] = useState(false)
  const [template, setTemplate] = useState<TemplateKind>('match')

  const activate = useCallback(() => {
    setFocus(RECRUITMENT_TOOL_ID)
  }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  useEffect(() => {
    setPlaceholder(active ? t('placeholder') : null)
    return () => {
      setPlaceholder(null)
    }
  }, [active, setPlaceholder, t])

  // oxlint-disable-next-line typescript/require-await -- ComposerSubmitInterceptor requires a Promise return type.
  useEffect(() => registerSubmitInterceptor(async (request) => {
    const inMode = request.composerFocus === undefined ? active : request.composerFocus.id === RECRUITMENT_TOOL_ID
    if (!inMode) return null
    const trimmed = request.text.trim()
    const matchPrefix = t('prompt.match').trim()
    const rubricPrefix = t('prompt.rubric').trim()
    const onlyPrefix = trimmed === '' || trimmed === matchPrefix || trimmed === rubricPrefix
    if (onlyPrefix && request.attachmentIds.length === 0) {
      return { kind: 'error', text: t('submit.empty') }
    }
    return null
  }), [active, registerSubmitInterceptor, t])

  const applyTemplate = useCallback((next: TemplateKind) => {
    setTemplate(next)
    setMenuOpen(false)
    const promptText = next === 'rubric'
      ? t('prompt.rubric')
      : next === 'export'
        ? t('prompt.export')
        : t('prompt.match')
    if (draft.trim().length === 0) {
      inputActions.setDraft(next === 'export' ? promptText : `${promptText}\n`)
    } else if (!draft.startsWith(promptText)) {
      inputActions.setDraft(`${promptText}\n${draft}`)
    }
  }, [draft, inputActions, t])

  if (focusedId !== null && !active) return null

  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('chip.open.aria')}
          icon={<IconFunnelOutlineRegular size={14} />}
          tag={t('chip.beta')}
          onClick={activate}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  const menuItems: MenuEntry[] = [
    { id: 'match', label: t('chip.template.match') },
    { id: 'rubric', label: t('chip.template.rubric') },
    { id: 'export', label: t('chip.template.export') },
  ]
  const currentLabel = template === 'rubric'
    ? t('chip.template.rubric')
    : template === 'export'
      ? t('chip.template.export')
      : t('chip.template.match')

  return (
    <ModeChip focused>
      <ModeChip.Segment
        kind="identity"
        label={t('chip.label')}
        icon={<IconFunnelOutlineRegular size={14} />}
      >
        {t('chip.label')}
      </ModeChip.Segment>
      <Menu
        open={menuOpen}
        portal
        side="top"
        items={menuItems}
        onSelect={id => { applyTemplate(id as TemplateKind) }}
        onClose={() => { setMenuOpen(false) }}
        anchor={(
          <ModeChip.Segment
            kind="target"
            label={t('chip.template.aria')}
            expanded={menuOpen}
            onClick={() => { setMenuOpen(open => !open) }}
          >
            {currentLabel}
          </ModeChip.Segment>
        )}
      />
      <ModeChip.Exit label={t('chip.close.aria')} onClick={() => { setFocus(null) }} />
    </ModeChip>
  )
}
