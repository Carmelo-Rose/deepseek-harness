/** Locale-owned release note chrome. Note sentences live in the notes file. */

/** Simplified Chinese dictionary; owns the complete key set. */
export const zh = {
  promptTitle: '{date} 更新',
  acknowledge: '知道了',
  close: '关闭',
  entry: '更新日志',
  empty: '还没有已确认的更新',
  historyTitle: '更新日志',
  'group.features': '新功能',
  'group.improvements': '改进',
  'group.fixes': '修复',
} satisfies Record<string, string>

/** Keys used by the release notes locale namespace. */
export type ReleaseNoteKey = keyof typeof zh

/** English dictionary checked against the Chinese key set. */
export const en = {
  promptTitle: '{date} update',
  acknowledge: 'Got it',
  close: 'Close',
  entry: 'Release notes',
  empty: 'No confirmed updates yet',
  historyTitle: 'Release notes',
  'group.features': 'New features',
  'group.improvements': 'Improvements',
  'group.fixes': 'Fixes',
} satisfies Record<ReleaseNoteKey, string>
