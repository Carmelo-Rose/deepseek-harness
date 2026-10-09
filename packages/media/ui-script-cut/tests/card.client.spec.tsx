// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Card } from '../src/client/Card.tsx'
import { zh } from '../src/client/locales.ts'
import type { View } from '../src/client/wire.ts'

const taskId = '10101010-1010-4010-8010-101010101010'
const t = (key: string) => (zh as Record<string, string>)[key] ?? key
afterEach(cleanup)

it('labels a trim tool result and opens its matching review', () => {
  const openReview = vi.fn()
  const props = {
    phase: 'result',
    block: { meta: { taskId, action: 'create', mode: 'trim' }, content: [] },
    openReview,
    read: vi.fn(() => new Promise<View>(() => {})),
    pollIntervalMs: 2000,
    t,
  } as Parameters<typeof Card>[0]
  const { container } = render(<Card {...props} />)
  expect(container.querySelector('[data-mode="trim"]')).toBeTruthy()
  expect(screen.getByText('口播去停顿')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '打开口播去停顿审片' }))
  expect(openReview).toHaveBeenCalledWith(taskId)
})
