/**
 * Framework-free boot page. It adopts the inline marker when the document
 * already painted one, and removes that same marker when boot finishes.
 * @module @deepseek-ai/dsh-client-web/src/boot-page
 */
import type { LoaderEntryState } from './loader-status.ts'
import {
  bootMarkerMarkup, ensureBootMarkerStyle, type BootMarkerPhase,
} from './boot-marker.ts'
import { bootLabels, type BootLabels } from './locales/boot.ts'

/** Kernel-owned page mounted below the application's root element. */
export class BootPage {
  private readonly root: HTMLElement
  private readonly card: HTMLElement
  private readonly status: HTMLElement
  private readonly labels: BootLabels
  private readonly statusHtml: string
  private readonly states = new Map<string, LoaderEntryState>()
  private phase: BootMarkerPhase
  private failure: string | undefined

  /**
   * Adopt an existing inline marker, or build the same marker when absent.
   * @param container - Application mount point.
   */
  constructor(container: HTMLElement) {
    ensureBootMarkerStyle(container.ownerDocument)
    const existing = container.querySelector<HTMLElement>(':scope > [data-dsh-boot]')
    const card = existing?.querySelector<HTMLElement>('[data-dsh-boot-phase]')
    const status = existing?.querySelector<HTMLElement>('[data-dsh-boot-status]')
    const dots = existing?.querySelector<HTMLElement>('[data-dsh-boot-spinner]')
    if (existing !== null && card !== null && card !== undefined
      && status !== null && status !== undefined && dots !== null && dots !== undefined) {
      this.root = existing
      this.card = card
      this.status = status
    } else {
      existing?.remove()
      const template = container.ownerDocument.createElement('template')
      template.innerHTML = bootMarkerMarkup('loading')
      const created = template.content.firstElementChild
      if (!(created instanceof HTMLElement)) throw /* plain-error: BootPage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('web boot: boot marker markup is empty')
      this.root = created
      const createdCard = created.querySelector<HTMLElement>('[data-dsh-boot-phase]')
      const createdStatus = created.querySelector<HTMLElement>('[data-dsh-boot-status]')
      if (createdCard === null || createdStatus === null) throw /* plain-error: BootPage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('web boot: boot marker markup is incomplete')
      this.card = createdCard
      this.status = createdStatus
      container.append(created)
    }
    this.labels = bootLabels(container.ownerDocument.documentElement.lang)
    this.statusHtml = this.status.innerHTML
    this.phase = this.card.dataset.dshBootPhase === 'preparing' ? 'preparing' : 'loading'
    this.card.dataset.dshBootPhase = this.phase
  }

  /**
   * Switch the marker to the loading status once the host is ready.
   * A failure report already on the page stays in place.
   */
  showLoading(): void {
    this.phase = 'loading'
    this.render()
  }

  /**
   * Project one loader entry's fiber state.
   * @param id - Loader entry name.
   * @param state - Projected fiber state.
   */
  setState(id: string, state: LoaderEntryState): void {
    this.states.set(id, state)
    this.render()
  }

  /**
   * Display the boot failure report and stop the dots.
   * @param message - Failure report text.
   */
  fail(message: string): void {
    this.failure = message
    this.render()
  }

  /** Detach the page before or after the UI renderer takes the mount point. */
  dispose(): void {
    this.root.remove()
  }

  /** Keep the inline status, or replace it with the failure report. */
  private render(): void {
    const failed = [...this.states].filter(([, state]) => state === 'failed').map(([id]) => id)
    if (this.failure === undefined && failed.length === 0) {
      this.card.dataset.dshBootPhase = this.phase
      if (this.status.innerHTML !== this.statusHtml) this.status.innerHTML = this.statusHtml
      return
    }
    this.card.dataset.dshBootPhase = 'failed'
    const lines = [this.labels.failed, ...failed]
    if (this.failure !== undefined) lines.push(this.failure)
    this.status.textContent = lines.join('\n')
  }
}
