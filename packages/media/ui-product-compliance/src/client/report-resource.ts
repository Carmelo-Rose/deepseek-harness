/** Authorized report refresh and evidence URL lifetime use the shared resource model. */
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { useEffect, useRef } from 'react'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ComplianceAssetId, CompliancePublished, ComplianceReport, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { parseReportAddress, reportAddress, type ComplianceApi } from './api.ts'

/** An object URL lives only while its resource has subscribers. */
export interface ComplianceImageResource { readonly src: string; readonly name: string }

/** Package-owned refresh commands preserve the shared resource's last good value. */
export interface ComplianceReportRefresh {
  readonly request: (address: string) => void
  readonly reconnect: () => void
  readonly subscribe: (address: string, listener: () => void) => () => void
}

/**
 * Create plugin-local read commands without retaining report data.
 * @returns listeners owned by their open report resources.
 */
export function createReportRefresh(): ComplianceReportRefresh {
  const listeners = new Map<string, Set<() => void>>()
  return {
    request: (address) => { for (const listener of listeners.get(address) ?? []) listener() },
    reconnect: () => { for (const entries of listeners.values()) for (const listener of entries) listener() },
    subscribe: (address, listener) => {
      const entries = listeners.get(address) ?? new Set<() => void>()
      entries.add(listener)
      listeners.set(address, entries)
      return () => { entries.delete(listener); if (entries.size === 0) listeners.delete(address) }
    },
  }
}

/**
 * Bind incoming publication changes to the existing shared report resource.
 * @param refresh - request a read for a Session-owned report.
 * @returns an injected hook that refreshes on later publications; resource subscription owns its first read.
 */
export function createReportUpdates(refresh: (reportId: ComplianceReportId) => void): (publication: CompliancePublished) => void {
  return function useReportUpdates(publication) {
    const previous = useRef(publication)
    useEffect(() => {
      if (previous.current === publication) return
      previous.current = publication
      refresh(publication.reportId)
    }, [publication])
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    /** The latest authorized snapshot of one inspection report. */
    'product-compliance': ComplianceReport
    /** One original image, revoked when its last preview closes. */
    'product-compliance-asset': ComplianceImageResource
  }
}

/**
 * Stream snapshots while a report can change, with one read outstanding at a time.
 * @param api - Session-authorized report callback.
 * @param refresh - explicit read commands that keep the resource open between reads.
 * @returns the report resource provider.
 */
export function reportResource(api: Pick<ComplianceApi, 'report' | 'sharedReport'>, refresh?: ComplianceReportRefresh): ResourceProvider<'product-compliance'> {
  return {
    protocol: 'product-compliance',
    async *open(address, { signal }) {
      const aborted = (): boolean => signal.aborted
      const target = parseReportAddress(address)
      if (target === undefined) {
        yield { ok: false, error: new RemoteError('gateway/internal', 'Invalid compliance report address.', {}) }
        return
      }
      const poll = { requested: false }
      const refreshRequested = (): boolean => poll.requested
      let wake: (() => void) | undefined
      const unsubscribe = refresh?.subscribe(reportAddress(target.sessionId, target.reportId), () => { poll.requested = true; wake?.() })
      try { while (!aborted()) {
        poll.requested = false
        let running = false
        try {
          const report = target.shared === true
            ? await api.sharedReport(target.sessionId, { reportId: target.reportId }, signal)
            : await api.report(target.sessionId, { reportId: target.reportId }, signal)
          if (aborted()) return
          yield { ok: true, value: report }
          running = report.state === 'running' || report.state === 'awaiting-user'
          if (!running && refresh === undefined) return
        } catch (error) {
          // Report transport failures expose no Host path or request payload.
          void error
          if (!aborted()) yield { ok: false, error: new RemoteError('gateway/internal', 'Compliance report unavailable.', {}) }
          if (refresh === undefined) return
        }
        if (!refreshRequested() && !aborted()) await new Promise<void>((resolve) => {
          const done = (): void => {
            if (timer !== undefined) clearTimeout(timer)
            signal.removeEventListener('abort', done)
            wake = undefined
            resolve()
          }
          const timer = running ? setTimeout(done, 1500) : undefined
          wake = done
          signal.addEventListener('abort', done, { once: true })
          if (signal.aborted || refreshRequested()) done()
        })
      } } finally { unsubscribe?.() }
    },
  }
}

/**
 * Resolve an evidence asset to a private object URL for one preview lifetime.
 * @param api - Session-authorized asset callback.
 * @returns the evidence image provider.
 */
export function imageResource(api: Pick<ComplianceApi, 'asset'>): ResourceProvider<'product-compliance-asset'> {
  return {
    protocol: 'product-compliance-asset',
    async *open(address, { signal }) {
      let src: string | undefined
      try {
        const url = new URL(address)
        const parts = url.pathname.split('/').filter(Boolean)
        if (url.protocol !== 'dsh-resource:' || url.hostname !== 'product-compliance-asset' || parts.length !== 3) throw /* plain-error: open throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('invalid-address')
        const target = parseReportAddress(`dsh-resource://product-compliance/${parts[0]}/${parts[1]}`)
        const assetId = decodeURIComponent(parts[2] as string)
        if (target === undefined || !/^[\w-]{1,200}$/.test(assetId)) throw /* plain-error: open throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('invalid-address')
        const asset = await api.asset(target.sessionId, { reportId: target.reportId, assetId: assetId as ComplianceAssetId }, signal)
        if (signal.aborted) return
        if (!/^image\/(?:jpeg|png|webp)$/.test(asset.mediaType)) throw /* plain-error: open throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('not-an-image')
        src = URL.createObjectURL(new Blob([new Uint8Array(asset.data)], { type: asset.mediaType }))
        yield { ok: true, value: { src, name: asset.name } }
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', () => { resolve() }, { once: true })
        })
      } catch (error) {
        // Invalid or foreign evidence stays unavailable instead of using a raw URL.
        void error
        if (!signal.aborted) yield { ok: false, error: new RemoteError('gateway/internal', 'Compliance image unavailable.', {}) }
      } finally {
        if (src !== undefined) URL.revokeObjectURL(src)
      }
    },
  }
}

/**
 * Address the original evidence without putting a Host filename into a URL.
 * @param report - owning report coordinates.
 * @param assetId - evidence identity recorded in that report.
 * @returns resource URL for the shared image provider.
 */
export function imageAddress(report: Parameters<typeof reportAddress>, assetId: ComplianceAssetId): string {
  return `${reportAddress(...report).replace('://product-compliance/', '://product-compliance-asset/')}/${encodeURIComponent(assetId)}`
}
