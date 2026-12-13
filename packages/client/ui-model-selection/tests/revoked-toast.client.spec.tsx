// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ModelSelectionRevokedToastProps } from '../src/client/ModelSelectionRevokedToast.tsx'
import { createModelSelectionRevokedToastSource, ModelSelectionRevokedToast } from '../src/client/ModelSelectionRevokedToast.tsx'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

describe('model-selection revocation notice', () => {
  it('shows the selected default model in a toast that survives the source surface', () => {
    const source = createModelSelectionRevokedToastSource()
    const props = {
      useModelSelectionRevoked: bindSnapshotSelector(source.hooks.modelSelectionRevoked),
      dismiss: source.dismiss,
      t: makeTranslate(zh),
    } as ModelSelectionRevokedToastProps
    render(<ModelSelectionRevokedToast {...props} />)

    act(() => { source.report('DeepSeek-V4-Flash') })
    expect(screen.getByRole('alert').textContent).toBe('当前模型已不可用，已切换至默认模型 DeepSeek-V4-Flash')
  })
})
