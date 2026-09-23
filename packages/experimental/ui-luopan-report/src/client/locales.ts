/** Localized copy for report cards, query controls, and follow-up prompts. */
export const zh = {
  title: '罗盘报告', open: '查看完整报告', events: '异动明细', board: '榜单快照',
  summary: '异动 {events} 条 · 采集 {categories} 类 · 失败 {failed} 类',
  baseline: '首次基线 {baseline} 类 · 无异动 {quiet} 类', backlog: '包含此前轮次积压',
  loading: '正在读取报告…', failed: '无法读取报告，请确认登录账号或稍后重试。', retry: '重试',
  empty: '没有匹配的商品', all: '全部', round: '采集轮次', scope: '榜单', category: '类目',
  search: '搜索商品', eventType: '异动类型', sort: '排序', delta: '升幅优先', rank: '名次优先',
  total: '共 {total} 条', previous: '上一页', next: '下一页', product: '商品',
  movement: '本轮 {current} · 上轮 {previous} · 升幅 {delta}',
  metrics: '价格 {price} · 支付金额 {amount}', extra: '点击 {clicks} · 商品卡订单 {orders}',
  ask: '追问这份报告', question: '输入你的问题', send: '发送追问', sending: '正在发送…',
  prompt: '请基于当前任务中的罗盘报告 #{reportId}（{date}，{time}）回答：{question}\n查询罗盘工具时请传 reportId="{reportId}"，以这份报告的批次为准。',
  unavailable: '报告不存在或当前账号无权查看，请切换账号。', account: '切换账号', dismiss: '关闭',
  'event.NEW_ENTRY': '新进榜', 'event.RANK_UP_50': '上升 50+', 'event.RANK_UP_100': '上升 100+', 'event.RANK_UP_150': '上升 150+',
}

/** Dictionary keys shared by both languages. */
export type ReportKey = keyof typeof zh

/** English report vocabulary. */
export const en = {
  title: 'Luopan report', open: 'Open full report', events: 'Rank movements', board: 'Board snapshot',
  summary: '{events} events · {categories} categories collected · {failed} failed',
  baseline: '{baseline} first baselines · {quiet} unchanged categories', backlog: 'Includes earlier rounds',
  loading: 'Loading report…', failed: 'Could not load this report. Check your account or retry later.', retry: 'Retry',
  empty: 'No matching products', all: 'All', round: 'Collection round', scope: 'Board', category: 'Category',
  search: 'Search products', eventType: 'Movement type', sort: 'Sort', delta: 'Largest climb', rank: 'Best rank',
  total: '{total} rows', previous: 'Previous', next: 'Next', product: 'Product',
  movement: 'Current {current} · Previous {previous} · Climb {delta}',
  metrics: 'Price {price} · Payment {amount}', extra: 'Clicks {clicks} · Product-card orders {orders}',
  ask: 'Ask about this report', question: 'Your question', send: 'Send question', sending: 'Sending…',
  prompt: 'Answer using Luopan report #{reportId} in this task ({date}, {time}): {question}\nPass reportId="{reportId}" to Luopan tools to query this report’s frozen batch.',
  unavailable: 'This report is missing or unavailable to this account. Switch accounts to continue.', account: 'Switch account', dismiss: 'Close',
  'event.NEW_ENTRY': 'New entry', 'event.RANK_UP_50': 'Climbed 50+', 'event.RANK_UP_100': 'Climbed 100+', 'event.RANK_UP_150': 'Climbed 150+',
} satisfies Record<ReportKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Report reading and explicit follow-up actions. */
    luopanReport: ReportKey
  }
}
