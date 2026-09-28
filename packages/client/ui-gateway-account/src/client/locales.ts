/** Simplified Chinese gateway-account dictionary. */
export const zh = {
  account: '账号',
  signedInAs: '当前登录',
  console: '管理台',
  signOut: '退出登录',
} satisfies Record<string, string>
/** Gateway-account locale key union. */
export type GatewayAccountKey = keyof typeof zh
/** English gateway-account dictionary. */
export const en = {
  account: 'Account',
  signedInAs: 'Signed in as',
  console: 'Admin console',
  signOut: 'Sign out',
} satisfies Record<GatewayAccountKey, string>
