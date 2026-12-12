// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ModelSelectionRevokedToastNotice, ModelSelectionRevokedToastProps } from '../src/client/ModelSelectionRevokedToast.tsx'
import { createModelSelectionRevokedToastSource, ModelSelectionRevokedToast } from '../src/client/ModelSelectionRevokedToast.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

describe('model-selection revocation notice', () => {
  it('shows the selected default model in a toast that survives the source surface', () => {
    const source = createModelSelectionRevokedToastSource()
    const useModelSelectionRevoked = <T,>(select: (notice: ModelSelectionRevokedToastNotice | null) => T): T =>
      useSyncExternalStore(
        listener => source.hooks.modelSelectionRevoked.subscribe(listener),
        () => select(source.hooks.modelSelectionRevoked.getSnapshot()),
        () => select(source.hooks.modelSelectionRevoked.getSnapshot()),
      )
    const props = {
      useModelSelectionRevoked,
      dismiss: source.dismiss,
      t: (key: keyof typeof zh, params?: Record<string, unknown>) => params === undefined
        ? zh[key]
        : zh[key].replace(/\{(\w+)\}/g, (match, name: string) => name in params ? String(params[name]) : match),
    } as unknown as ModelSelectionRevokedToastProps
    render(<ModelSelectionRevokedToast {...props} />)

    act(() => { source.report('DeepSeek-V4-Flash') })
    expect(screen.getByRole('alert').textContent).toBe('当前模型已不可用，已切换至默认模型 DeepSeek-V4-Flash')
  })
})
