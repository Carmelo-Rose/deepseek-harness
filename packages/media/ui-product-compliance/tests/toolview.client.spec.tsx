// @vitest-environment jsdom
/** Submission rows omit raw parameters and defer report content to its dedicated card. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { ComplianceToolView } from '../src/client/ComplianceToolView.tsx'
import { complianceUserMessage } from '../src/client/prompt.ts'
import { t } from './fixtures.client.ts'

afterEach(cleanup)

function props(phase: 'preparing' | 'start' | 'result', urls?: readonly string[], error?: string): Parameters<typeof ComplianceToolView>[0] {
  const argsRaw = JSON.stringify(urls === undefined ? {} : { urls })
  const head = { callId: 'compliance-call', name: 'product_compliance_check', turn: 1, step: 1,
    time: 0, subCalls: [], args: PartialArguments.fromText(argsRaw) }
  if (phase === 'preparing') return { t, phase, block: { ...head, phase } }
  if (phase === 'start') return { t, phase, block: { ...head, phase, argsRaw } }
  return { t, phase, block: {
    ...head, kind: 'tool-result', seq: 1, call: { name: head.name, argsRaw }, callTime: 0,
    content: error === undefined ? [] : [{ type: 'text', text: error }], isError: error !== undefined,
  } }
}

describe('conversational inspection submission', () => {
  it('fills a stable ordinary user message with one link per line', () => {
    expect(complianceUserMessage(['https://item.taobao.com/item.htm?id=1', 'https://detail.tmall.com/item.htm?id=2']))
      .toBe('请检测以下商品是否违规：\nhttps://item.taobao.com/item.htm?id=1\nhttps://detail.tmall.com/item.htm?id=2')
  })

  it.each(['preparing', 'start'] as const)('shows one progress line during %s', (phase) => {
    const view = render(<ComplianceToolView {...props(phase, ['https://item.taobao.com/item.htm?id=1'])} />)
    expect(screen.getByRole('status').textContent).toBe('正在提交检测')
    expect(view.container.textContent).not.toContain('item.taobao.com')
  })

  it('shows the submitted link count without repeating the report or JSON arguments', () => {
    const view = render(<ComplianceToolView {...props('result', ['https://a.example', 'https://b.example'])} />)
    expect(screen.getByRole('status').textContent).toBe('已提交检测 · 2 个链接')
    expect(view.container.textContent).not.toContain('https://')
    expect(view.container.querySelector('pre')).toBeNull()
  })

  it('keeps old calls without arguments compact and displays tool errors', () => {
    const view = render(<ComplianceToolView {...props('result')} />)
    expect(screen.getByRole('status').textContent).toBe('已提交检测')
    view.rerender(<ComplianceToolView {...props('result', [], '商品链接不可访问')} />)
    expect(screen.getByRole('alert').textContent).toBe('商品链接不可访问')
    view.rerender(<ComplianceToolView {...props('result', [], '')} />)
    expect(screen.getByRole('alert').textContent).toBe('操作没有完成，请稍后重试')
  })
})
