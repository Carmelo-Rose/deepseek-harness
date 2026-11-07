/** Gateway launch flag that locks six General settings for a non-administrator tenant. */

/** Field on the chat settings entry that publishes the lock to the browser. */
export const MEMBER_GENERAL_LOCKED_FIELD = 'memberGeneralLocked'

/**
 * Whether a gateway tenant launch locks the six General settings.
 * The gateway publishes `DSH_GATEWAY_ADMIN` as `true` or `false` from its
 * administrator-role check. Desktop and standalone Web leave the variable unset.
 * @param adminFlag - the process value of `DSH_GATEWAY_ADMIN`.
 * @returns `true` only for the gateway's non-administrator value `false`.
 */
export function gatewayMemberLocksGeneralSettings(adminFlag: string | undefined): boolean {
  return adminFlag === 'false'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Drop a stored copy of the lock so schema defaults keep the launch value.
 * @param config - raw plugin config before schema validation.
 * @returns the same value when it has no stored lock, otherwise a shallow copy without that field.
 */
export function configWithoutMemberGeneralLock(config: unknown): unknown {
  if (!isRecord(config) || !Object.hasOwn(config, MEMBER_GENERAL_LOCKED_FIELD)) return config
  const rest: Record<string, unknown> = { ...config }
  delete rest[MEMBER_GENERAL_LOCKED_FIELD]
  return rest
}
