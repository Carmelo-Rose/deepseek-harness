import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { IconFunnelOutlineRegular, Menu, ModeChip, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComposerSubmitInterceptor, ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { DEWU_SOURCING_TOOL_ID } from './constants.ts'
import { parseDewuSourcingSources } from './sources.ts'

/** Browser callbacks and live values consumed by the Dewu sourcing chip. */
export interface DewuSourcingChipInjected {
  /** Take or release composer tool focus for this entry. */
  setFocus: (id: string | null) => void
  /** Set the focused tool's draft placeholder. */
  setPlaceholder: (text: string | null) => void
  /** Validate requests captured in sourcing mode before the ordinary conversation sink. */
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  hooks: {
    /** The entry id holding composer tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
    /** Every registered composer tool in row order. */
    toolRoster: ObservableSnapshot<readonly ComposerTool[]>
  }
}

/** Dewu sourcing chip props. */
export type DewuSourcingChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<DewuSourcingChipInjected>
  & PropsLocale<'dewuSourcing'>

/** Composer entry for mixed 1688 catalog and direct-product sourcing. */
export function DewuSourcingChip({
  inputActions, useInput, useToolFocus, setFocus, setPlaceholder, registerSubmitInterceptor, registerActivation, t,
}: DewuSourcingChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === DEWU_SOURCING_TOOL_ID
  const draft = useInput(state => state.draft)
  const summary = useMemo(() => parseDewuSourcingSources(draft), [draft])
  const [summaryOpen, setSummaryOpen] = useState(false)
  const previousPrompt = useRef<string | null>(null)
  const activate = useCallback(() => { setFocus(DEWU_SOURCING_TOOL_ID) }, [setFocus])
  const closeSummary = useCallback(() => { setSummaryOpen(false) }, [])
  const toggleSummary = useCallback(() => { setSummaryOpen(value => !value) }, [])
  const exitSourcing = useCallback(() => { setFocus(null) }, [setFocus])
  const ignoreMenuSelect = useCallback(() => undefined, [])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  let prompt: string
  if (summary.catalogs.length === 0) prompt = t('prompt.products')
  else if (summary.products.length === 0) prompt = t('prompt.catalogs')
  else prompt = t('prompt.mixed')

  useEffect(() => {
    setPlaceholder(active ? t('placeholder') : null)
    return () => { setPlaceholder(null) }
  }, [active, setPlaceholder, t])

  // oxlint-disable-next-line typescript/require-await -- the interceptor face requires a Promise; every check here is synchronous
  useEffect(() => registerSubmitInterceptor(async (request) => {
    const sourcing = request.composerFocus === undefined ? active : request.composerFocus.id === DEWU_SOURCING_TOOL_ID
    if (!sourcing) return null
    if (request.attachmentIds.length > 0) return { kind: 'error', text: t('submit.attachments') }
    const parsed = parseDewuSourcingSources(request.text)
    if (parsed.catalogs.length + parsed.products.length === 0) return { kind: 'error', text: t('submit.noSources') }
    if (parsed.invalidUrls.length > 0) return { kind: 'error', text: t('submit.invalidUrls') }
    return null
  }), [active, registerSubmitInterceptor, t])

  useEffect(() => {
    if (!active || summary.catalogs.length + summary.products.length === 0) return
    const previous = previousPrompt.current
    if (previous !== null && draft.startsWith(previous)) {
      if (previous !== prompt) inputActions.setDraft(`${prompt}${draft.slice(previous.length)}`)
    } else if (!draft.startsWith(prompt)) {
      inputActions.setDraft(`${prompt}\n${draft}`)
    }
    previousPrompt.current = prompt
  }, [active, draft, inputActions, prompt, summary.catalogs.length, summary.products.length])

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

  const items: MenuEntry[] = [
    ...summary.catalogs.map((source, index) => ({
      id: `catalog-${String(index)}`,
      label: t('summary.catalog', { url: source.url }),
      disabled: true,
    })),
    ...summary.products.map(source => ({
      id: `product-${source.kind === 'product' ? source.offerId : ''}`,
      label: t('summary.product', { offerId: source.kind === 'product' ? source.offerId : '' }),
      disabled: true,
    })),
    ...summary.invalidUrls.map((url, index) => ({
      id: `invalid-${String(index)}`,
      label: t('summary.invalid', { url }),
      disabled: true,
    })),
    ...summary.duplicateCount === 0 ? [] : [{
      id: 'duplicates',
      label: t('summary.duplicates', { count: summary.duplicateCount }),
      disabled: true,
    }],
  ]
  let summaryLabel: string
  if (summary.catalogs.length > 0 && summary.products.length > 0) {
    summaryLabel = t('summary.mixed', { catalogs: summary.catalogs.length, products: summary.products.length })
  } else if (summary.catalogs.length > 0) {
    summaryLabel = t('summary.catalogs', { count: summary.catalogs.length })
  } else {
    summaryLabel = t('summary.products', { count: summary.products.length })
  }

  return (
    <ModeChip focused>
      <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconFunnelOutlineRegular size={14} />}>
        {t('chip.label')}
      </ModeChip.Segment>
      <Menu
        open={summaryOpen}
        portal
        side="top"
        compact
        items={items.length === 0 ? [{ id: 'empty', label: t('summary.empty'), disabled: true }] : items}
        onSelect={ignoreMenuSelect}
        onClose={closeSummary}
        anchor={(
          <ModeChip.Segment kind="target" label={t('summary.aria')} expanded={summaryOpen}
            onClick={toggleSummary}>
            {summary.catalogs.length + summary.products.length === 0 ? t('summary.empty') : summaryLabel}
          </ModeChip.Segment>
        )}
      />
      <ModeChip.Exit label={t('chip.close.aria')} onClick={exitSourcing} />
    </ModeChip>
  )
}
