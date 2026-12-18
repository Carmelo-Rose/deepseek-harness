import { BrandWordmark } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HeroBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'

type OfficialBrandMarkProps = HeroBrandMarkOwnerProps & SidebarBrandMarkOwnerProps

/**
 * Render the official mark with the presentation requested by its host surface.
 * @param props - Host-supplied mark presentation.
 * @returns the official Baoluo logo.
 */
export function OfficialBrandMark({ size, className }: OfficialBrandMarkProps) {
  return <img src="/baoluo-logo.png" width={size} height={size} className={className} alt="" />
}

/**
 * Render the official Baoluo wordmark without its independently slotted logo.
 * @returns the official Baoluo name wordmark.
 */
export function OfficialBrandName() {
  return <BrandWordmark includeMark={false} />
}
