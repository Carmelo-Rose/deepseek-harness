import type { Context } from '@deepseek-ai/cordis'
import type { BundleInfo, ChangeResult } from '@deepseek-ai/dsh-api-remotes/client'

/** Only these shipped bundles may be switched from personal preferences. */
export const featureBundles = {
  timeline: '@deepseek-ai/dsh-timeline',
  titles: '@deepseek-ai/dsh-experimental-session-titles-bundle',
} as const

/** Profile features supported by the preferences card. */
export type Feature = keyof typeof featureBundles

/** Bind profile-scoped manager calls without requiring the plugin manager page.
 * @param ctx - Current client connection and locale.
 * @returns Actions limited to shipped conversation features.
 */
export function preferenceFeatures(ctx: Context): {
  read(): Promise<BundleInfo[]>
  change(feature: Feature, enabled: boolean): Promise<ChangeResult['application']>
  preview(feature: Feature): string
} {
  return {
    async read(): Promise<BundleInfo[]> {
      const manager = ctx.get('remote')?.pluginManager
      if (!manager) return []
      const result = await manager.listBundles({ names: Object.values(featureBundles) })
      if (!result.ok) throw /* plain-error: read throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('preferences unavailable')
      return result.value.filter(row => row.official && Object.values(featureBundles).some(name => name === row.name))
    },
    async change(feature: Feature, enabled: boolean) {
      const manager = ctx.get('remote')?.pluginManager
      if (!manager || !Object.hasOwn(featureBundles, feature)) throw /* plain-error: change throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('feature unavailable')
      const result = await manager.setBundleEnabled(featureBundles[feature], enabled)
      if (!result.ok) throw /* plain-error: change throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('preference rejected')
      return result.value.application
    },
    preview(feature: Feature) {
      const path = ctx.locale.getSnapshot().active.startsWith('zh') ? 'preview.zh.svg' : 'preview.svg'
      const query = new URLSearchParams({ bundle: featureBundles[feature], document: ['docs', 'DETAIL.md'].join('/'), path })
      return new URL(`api/plugin-manager/detail-file?${query.toString()}`, document.baseURI).href
    },
  }
}
