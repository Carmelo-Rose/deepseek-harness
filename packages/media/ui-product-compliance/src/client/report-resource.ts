/** Authorized report refresh and evidence URL lifetime use the shared resource model. */
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { ComplianceAssetId, ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import { parseReportAddress, reportAddress, type ComplianceApi } from './api.ts'

/** An object URL lives only while its resource has subscribers. */
export interface ComplianceImageResource { readonly src: string; readonly name: string }

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** The latest authorized snapshot of one inspection report. */
    'product-compliance': ComplianceReport
    /** One original image, revoked when its last preview closes. */
    'product-compliance-asset': ComplianceImageResource
  }
}

function pause(signal: AbortSignal, duration: number): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
    const timer = setTimeout(done, duration)
    signal.addEventListener('abort', done, { once: true })
    if (signal.aborted) done()
  })
}

/**
 * Stream snapshots while a report can change, with one read outstanding at a time.
 * @param api - Session-authorized report callback.
 * @returns the report resource provider.
 */
export function reportResource(api: Pick<ComplianceApi, 'report'>): ResourceProvider<'product-compliance'> {
  return {
    protocol: 'product-compliance',
    async *open(address, { signal }) {
      const aborted = (): boolean => signal.aborted
      const target = parseReportAddress(address)
      if (target === undefined) {
        yield { ok: false, error: new RemoteError('gateway/internal', 'Invalid compliance report address.', {}) }
        return
      }
      while (!aborted()) {
        try {
          const report = await api.report(target.sessionId, { reportId: target.reportId }, signal)
          if (aborted()) return
          yield { ok: true, value: report }
          if (report.state !== 'running' && report.state !== 'awaiting-user') return
        } catch (error) {
          // Report transport failures expose no Host path or request payload.
          void error
          if (!aborted()) yield { ok: false, error: new RemoteError('gateway/internal', 'Compliance report unavailable.', {}) }
          return
        }
        await pause(signal, 1500)
      }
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
        if (url.protocol !== 'dsh-resource:' || url.hostname !== 'product-compliance-asset' || parts.length !== 3) throw new Error('invalid-address')
        const target = parseReportAddress(`dsh-resource://product-compliance/${parts[0] ?? ''}/${parts[1] ?? ''}`)
        const assetId = parts[2] === undefined ? '' : decodeURIComponent(parts[2])
        if (target === undefined || !/^[\w-]{1,200}$/.test(assetId)) throw new Error('invalid-address')
        const asset = await api.asset(target.sessionId, { reportId: target.reportId, assetId: assetId as ComplianceAssetId }, signal)
        if (signal.aborted) return
        if (!/^image\/(?:jpeg|png|webp)$/.test(asset.mediaType)) throw new Error('not-an-image')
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
