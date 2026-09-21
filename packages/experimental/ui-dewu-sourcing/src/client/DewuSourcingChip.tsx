import { useEffect, useMemo, useRef, useState } from 'react'
import { IconSearchOutline16, Menu, ModeChip, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { DEWU_SOURCING_TOOL_ID } from './constants.ts'
import { parseDewuSourcingSources } from './sources.ts'

/** Browser callbacks and live values consumed by the Dewu sourcing chip. */
export interface DewuSourcingChipInjected {
  /** Take or release composer tool focus for this entry. */
  setFocus: (id: string | null) => void
  /** Set the focused tool's draft placeholder. */
  setPlaceholder: (text: string | null) => void
  /** Validate focused-mode sends before the ordinary conversation sink. */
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

const LIMITS = [3, 5, 10, 20] as const

/** Composer entry for mixed 1688 catalog and direct-product sourcing. */
export function DewuSourcingChip({
  inputActions, useInput, useToolFocus, setFocus, setPlaceholder, registerSubmitInterceptor, t,
}: DewuSourcingChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === DEWU_SOURCING_TOOL_ID
  const draft = useInput(state => state.draft)
  const summary = useMemo(() => parseDewuSourcingSources(draft), [draft])
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [limitOpen, setLimitOpen] = useState(false)
  const [limit, setLimit] = useState<number | null>(null)
  const previousPrompt = useRef<string | null>(null)

  const prompt = limit === null ? t('prompt.default') : t('prompt.limit', { count: limit })

  useEffect(() => {
    setPlaceholder(active ? t('placeholder') : null)
    return () => { setPlaceholder(null) }
  }, [active, setPlaceholder, t])

  useEffect(() => registerSubmitInterceptor(async (request) => {
    if (!active) return null
    if (request.attachmentIds.length > 0) return { kind: 'error', text: t('submit.attachments') }
    const parsed = parseDewuSourcingSources(request.text)
    if (parsed.catalogs.length + parsed.products.length === 0) return { kind: 'error', text: t('submit.noSources') }
    if (parsed.invalidUrls.length > 0) return { kind: 'error', text: t('submit.invalidUrls') }
    if (limit !== null && parsed.products.length + parsed.catalogs.length * limit > 200) {
      return { kind: 'error', text: t('submit.tooMany') }
    }
    return null
  }), [active, limit, registerSubmitInterceptor, t])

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
          icon={<IconSearchOutline16 size={14} />}
          onClick={() => { setFocus(DEWU_SOURCING_TOOL_ID) }}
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
  const counts = t('summary.counts', {
    catalogs: summary.catalogs.length,
    products: summary.products.length,
  })

  return (
    <ModeChip focused>
      <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconSearchOutline16 size={14} />}>
        {t('chip.label')}
      </ModeChip.Segment>
      <Menu
        open={summaryOpen}
        portal
        side="top"
        items={items.length === 0 ? [{ id: 'empty', label: t('summary.empty'), disabled: true }] : items}
        onSelect={() => undefined}
        onClose={() => { setSummaryOpen(false) }}
        anchor={(
          <ModeChip.Segment kind="target" label={t('summary.aria')} expanded={summaryOpen}
            onClick={() => { setSummaryOpen(value => !value) }}>
            {summary.catalogs.length + summary.products.length === 0 ? t('summary.empty') : counts}
          </ModeChip.Segment>
        )}
      />
      <Menu
        open={limitOpen}
        portal
        side="top"
        selectedId={limit === null ? 'default' : String(limit)}
        items={[
          { id: 'default', label: t('limit.menu.default') },
          ...LIMITS.map(value => ({ id: String(value), label: t('limit.value', { count: value }) })),
        ]}
        onSelect={(id) => {
          setLimit(id === 'default' ? null : Number(id))
          setLimitOpen(false)
        }}
        onClose={() => { setLimitOpen(false) }}
        anchor={(
          <ModeChip.Segment kind="param" label={t('limit.aria')} expanded={limitOpen}
            onClick={() => { setLimitOpen(value => !value) }}>
            {limit === null ? t('limit.default') : t('limit.value', { count: limit })}
          </ModeChip.Segment>
        )}
      />
      <ModeChip.Exit label={t('chip.close.aria')} onClick={() => { setFocus(null) }} />
    </ModeChip>
  )
}
