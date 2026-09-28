/** Simplified Chinese gateway-account dictionary. */
export const zh = {
  account: '账号',
  settings: '设置',
  console: '管理台',
  admin: '管理员',
  signOut: '退出登录',
} satisfies Record<string, string>
/** Gateway-account locale key union. */
export type GatewayAccountKey = keyof typeof zh
/** English gateway-account dictionary. */
export const en = {
  account: 'Account',
  settings: 'Settings',
  console: 'Admin console',
  admin: 'Admin',
  signOut: 'Log out',
} satisfies Record<GatewayAccountKey, string>
