/** Locale-owned release note chrome. Note sentences live in the notes file. */

/** Simplified Chinese dictionary; owns the complete key set. */
export const zh = {
  watch: '查看演示',
  demoHeading: '功能更新',
  allDemos: '全部演示 · {count}',
  collapseDemos: '收起',
  all: '查看全部更新',
  tryNow: '立即体验',
  launchFailed: '暂时无法打开，请重试',
  previous: '上一项',
  next: '下一项',
  play: '播放',
  pause: '暂停',
  enlarge: '放大演示',
  retry: '重试',
  unavailable: '视频暂时无法播放',
  promptTitle: '{date} 更新',
  acknowledge: '知道了',
  close: '关闭',
  entry: '更新日志',
  empty: '还没有已确认的更新',
  historyTitle: '更新日志',
  latest: '最新',
  historyHeading: '历史更新',
  date: '{year} 年 {month} 月 {day} 日',
  'count.features': '{count} 项新增',
  'count.improvements': '{count} 项改进',
  'count.fixes': '{count} 项修复',
  'group.features': '新功能',
  'group.improvements': '改进',
  'group.fixes': '修复',
} satisfies Record<string, string>

/** Keys used by the release notes locale namespace. */
export type ReleaseNoteKey = keyof typeof zh

/** English dictionary checked against the Chinese key set. */
export const en = {
  watch: 'Watch demo',
  demoHeading: 'Feature updates',
  allDemos: 'All demos · {count}',
  collapseDemos: 'Collapse',
  all: 'View all updates',
  tryNow: 'Try it now',
  launchFailed: 'Could not open this feature. Try again.',
  previous: 'Previous',
  next: 'Next',
  play: 'Play',
  pause: 'Pause',
  enlarge: 'Expand demo',
  retry: 'Retry',
  unavailable: 'Video unavailable',
  promptTitle: '{date} update',
  acknowledge: 'Got it',
  close: 'Close',
  entry: 'Release notes',
  empty: 'No confirmed updates yet',
  historyTitle: 'Release notes',
  latest: 'Latest',
  historyHeading: 'Earlier updates',
  date: '{month} {day}, {year}',
  'count.features': '{count} added',
  'count.improvements': '{count} improved',
  'count.fixes': '{count} fixed',
  'group.features': 'New features',
  'group.improvements': 'Improvements',
  'group.fixes': 'Fixes',
} satisfies Record<ReleaseNoteKey, string>

/** English fallback for Japanese until a translation lands. */
export const ja = { ...en }

/** English fallback for Spanish until a translation lands. */
export const es = { ...en }

/** English fallback for French until a translation lands. */
export const fr = { ...en }

/** English fallback for German until a translation lands. */
export const de = { ...en }

/** English fallback for Russian until a translation lands. */
export const ru = { ...en }

/** English fallback for Portuguese until a translation lands. */
export const pt = { ...en }
