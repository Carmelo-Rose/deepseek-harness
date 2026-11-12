/** Routes used to distinguish a Gateway workbench from a standalone web app. */
const GATEWAY_STATUS_ROUTE = '__gw/status'
const GATEWAY_ACCOUNT_ROUTE = '__gw/whoami'

/**
 * Whether the signed-in Gateway user may see the Plugins sidebar entry.
 * A standalone app has no status route and keeps its existing entry. Gateway
 * errors and unauthenticated requests fail closed while identity is unknown.
 * @param signal - abort signal for the owning sidebar registration.
 * @returns whether the Plugins sidebar entry may be registered.
 */
export async function canShowPluginPanel(signal: AbortSignal): Promise<boolean> {
  try {
    const status = await fetch(GATEWAY_STATUS_ROUTE, { credentials: 'same-origin', cache: 'no-store', signal })
    const contentType = status.headers.get('content-type') ?? ''
    if (status.status === 404 || (status.status === 200 && !contentType.includes('application/json'))) return true
    if (!status.ok || !contentType.includes('application/json')) return false
    const marker: unknown = await status.json()
    if (!isGatewayMarker(marker)) return false

    const response = await fetch(GATEWAY_ACCOUNT_ROUTE, { credentials: 'same-origin', cache: 'no-store', signal })
    if (!response.ok || !(response.headers.get('content-type') ?? '').includes('application/json')) return false
    const account: unknown = await response.json()
    return isGatewayAccount(account) && account.console
  } catch {
    return false
  }
}

function isGatewayMarker(value: unknown): value is { gateway: true } {
  return typeof value === 'object' && value !== null && 'gateway' in value && value.gateway === true
}

function isGatewayAccount(value: unknown): value is { console: boolean } {
  return typeof value === 'object' && value !== null && 'console' in value && typeof value.console === 'boolean'
}
