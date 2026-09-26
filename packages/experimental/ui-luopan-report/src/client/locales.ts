/** Localized copy for report cards, query controls, and follow-up prompts. */
export const zh = {
  title: '罗盘报告', open: '查看完整报告', events: '异动明细', board: '榜单快照',
  summary: '异动 {events} 条 · 采集 {categories} 类 · 失败 {failed} 类',
  baseline: '首次基线 {baseline} 类 · 无异动 {quiet} 类', backlog: '包含此前轮次积压',
  loading: '正在读取报告…', failed: '无法读取报告，请确认登录账号或稍后重试。', retry: '重试',
  empty: '没有匹配的商品', all: '全部', round: '采集轮次', scope: '榜单', category: '类目',
  search: '搜索商品', eventType: '异动类型', sort: '排序', delta: '升幅优先', rank: '名次优先',
  filters: '更多筛选', reset: '重置筛选', latestRound: '最新轮次',
  total: '共 {total} 条', previous: '上一页', next: '下一页', product: '商品',
  pageOf: '第 {page}/{pages} 页', previousRank: '上轮 {rank}', newEntry: '新进榜', payment: '支付金额区间 {amount}',
  boardMetrics: '点击 {clicks} · 商品卡订单 {orders}',
  addCandidate: '加入候选', removeCandidate: '移出候选', candidates: '本报告候选 {count} 件', noCandidates: '暂无候选商品',
  candidateAdded: '已加入本报告候选', candidateRemoved: '已移出本报告候选', candidateSaveFailed: '无法保存候选商品，请检查浏览器存储设置',
  askProduct: '追问', copyLink: '复制链接', copied: '链接已复制', copyFailed: '复制失败，请打开商品后手动复制链接',
  movement: '本轮 {current} · 上轮 {previous} · 升幅 {delta}',
  metrics: '价格 {price} · 支付金额 {amount}', extra: '点击 {clicks} · 商品卡订单 {orders}',
  ask: '追问报告', question: '输入你的问题', send: '发送追问', sending: '正在发送…',
  reportQuestion: '请找出本报告当前名次靠前且排名升幅大的商品，说明依据和需要核实的风险。',
  productQuestion: '请分析榜单 {scopeKey} 中的商品「{title}」（商品 ID {productId}）：{question}\n查询商品走势时请传 productId="{productId}"，只讨论这个榜单。',
  'productQuestion.trend': '梳理最近几轮名次、点击、商品卡订单和支付金额区间的变化，判断是否值得继续观察；缺少的数据请说明。',
  'productQuestion.new': '这次新进榜的名次如何？近几轮是否出现过？请说明值得继续观察的依据。',
  'productQuestion.down': '本轮名次下降了多少？结合近几轮走势提出可能原因，并说明还需核实哪些数据。',
  draftOccupied: '主输入框已有内容或正由其他工具使用，请先处理后再追问', prefillFailed: '无法打开主输入框，请重新打开该任务后重试',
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
  filters: 'More filters', reset: 'Reset filters', latestRound: 'Latest round',
  total: '{total} rows', previous: 'Previous', next: 'Next', product: 'Product',
  pageOf: 'Page {page}/{pages}', previousRank: 'Previous {rank}', newEntry: 'New entry', payment: 'Payment band {amount}',
  boardMetrics: 'Clicks {clicks} · Product-card orders {orders}',
  addCandidate: 'Add candidate', removeCandidate: 'Remove candidate', candidates: 'Candidates in this report: {count}', noCandidates: 'No candidates yet',
  candidateAdded: 'Added to this report’s candidates', candidateRemoved: 'Removed from this report’s candidates', candidateSaveFailed: 'Could not save candidates. Check browser storage settings.',
  askProduct: 'Ask', copyLink: 'Copy link', copied: 'Link copied', copyFailed: 'Could not copy the link. Open the product to copy it.',
  movement: 'Current {current} · Previous {previous} · Climb {delta}',
  metrics: 'Price {price} · Payment {amount}', extra: 'Clicks {clicks} · Product-card orders {orders}',
  ask: 'Ask about report', question: 'Your question', send: 'Send question', sending: 'Sending…',
  reportQuestion: 'Find products in this report with both strong current rank and large rank climbs. Explain the evidence and risks to check.',
  productQuestion: 'Analyze product "{title}" (product ID {productId}) in board {scopeKey}: {question}\nPass productId="{productId}" when querying product trends, and focus on this board.',
  'productQuestion.trend': 'Review recent rank, click, product-card order, and payment-band changes. Say whether it merits continued observation and identify missing data.',
  'productQuestion.new': 'How high did this product enter the board? Has it appeared in recent rounds? Explain why it merits continued observation.',
  'productQuestion.down': 'How far did its rank fall? Suggest possible reasons using recent observations, and identify data still needed to check them.',
  draftOccupied: 'The main composer has content or another tool is using it. Resolve that before asking.', prefillFailed: 'Could not open the main composer. Reopen this task and try again.',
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
