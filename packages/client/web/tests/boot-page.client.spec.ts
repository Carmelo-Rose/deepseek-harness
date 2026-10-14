// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { BootPage } from '../src/boot-page.ts'
import { bootMarkerMarkup } from '../src/boot-marker.ts'
import { en } from '../src/locales/boot.ts'

afterEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; document.documentElement.lang = 'en' })

function mount() {
  const el = document.createElement('div')
  document.body.append(el)
  return { el, page: new BootPage(el) }
}

function phaseOf(el: HTMLElement): string | undefined {
  return el.querySelector<HTMLElement>('[data-dsh-boot-phase]')?.dataset.dshBootPhase
}

describe('BootPage', () => {
  it('draws the loading marker before any plugin state arrives', () => {
    const { el } = mount()
    expect(el.querySelectorAll('[data-dsh-boot]')).toHaveLength(1)
    expect(el.textContent).toContain(en['boot.wordmark'])
    expect(phaseOf(el)).toBe('loading')
    expect(el.querySelectorAll('.dsh-boot-dot')).toHaveLength(3)
    expect(document.getElementById('dsh-boot-style')).not.toBeNull()
  })

  it('adopts the inline marker instead of painting a second one', () => {
    const el = document.createElement('div')
    document.body.append(el)
    el.innerHTML = bootMarkerMarkup('preparing')
    const marker = el.querySelector('[data-dsh-boot]')
    const page = new BootPage(el)
    expect(el.querySelectorAll('[data-dsh-boot]')).toHaveLength(1)
    expect(el.querySelector('[data-dsh-boot]')).toBe(marker)
    expect(phaseOf(el)).toBe('preparing')
    page.showLoading()
    expect(phaseOf(el)).toBe('loading')
    page.showLoading()
    expect(phaseOf(el)).toBe('loading')
  })

  it('keeps the same dots while entries are active or loading', () => {
    const { el, page } = mount()
    const dots = el.querySelector('[data-dsh-boot-spinner]')
    page.setState('a', 'active')
    page.setState('b', 'loading')
    expect(el.querySelector('[data-dsh-boot-spinner]')).toBe(dots)
    page.setState('b', 'active')
    expect(phaseOf(el)).toBe('loading')
    expect(el.textContent).toContain(en['boot.loading'])
    expect(el.textContent).not.toContain(en['boot.failed'])
  })

  it('lists failed entries and stops on the failure status', () => {
    document.documentElement.lang = 'zh-CN'
    const { el, page } = mount()
    page.setState('@deepseek-ai/dsh-client-ui-layout', 'failed')
    page.setState('ok', 'active')
    page.setState('@deepseek-ai/dsh-client-ui-tool', 'failed')
    expect(phaseOf(el)).toBe('failed')
    expect(el.textContent).toContain('失败')
    expect(el.textContent).toContain('@deepseek-ai/dsh-client-ui-layout')
    expect(el.textContent).toContain('@deepseek-ai/dsh-client-ui-tool')
    expect(el.textContent).not.toContain('ok')
    expect(el.textContent).not.toContain('正在加载')
  })

  it('shows the complete failure report', () => {
    const { el, page } = mount()
    const report = 'web boot: 1 entry did not activate\nx: pending (waiting for service: y)'
    page.fail(report)
    page.setState('a', 'active')
    expect(el.textContent).toContain(en['boot.failed'])
    expect(el.textContent).toContain(report)
    expect(el.textContent).not.toContain(en['boot.loading'])
    page.showLoading()
    expect(phaseOf(el)).toBe('failed')
  })

  it('restores the loading status when a failed entry recovers', () => {
    const { el, page } = mount()
    page.setState('a', 'failed')
    expect(phaseOf(el)).toBe('failed')
    page.setState('a', 'active')
    expect(phaseOf(el)).toBe('loading')
    expect(el.textContent).toContain(en['boot.loading'])
  })

  it('detaches on disposal', () => {
    const { el, page } = mount()
    page.dispose()
    expect(el.childNodes).toHaveLength(0)
  })
})
