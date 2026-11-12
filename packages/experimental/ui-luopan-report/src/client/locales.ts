/** Localized copy for report cards, query controls, candidates, and follow-up prompts. */
export const zh = {
  title: '罗盘报告', open: '查看完整报告', events: '异动明细', board: '榜单快照',
  'card.title': '{lane}异动', 'card.summary': '{events} 条异动 · 覆盖 {categories} 个二级类目',
  'card.distribution': '一级类目异动分布', 'card.category': '一级类目', 'card.count': '异动数',
  'card.failed': '{failed} 个类目采集异常', frozen: '批次冻结 · {time} · 北京时间',
  baseline: '基线 {baseline} · 无异动 {quiet}', backlog: '含此前积压',
  'headline.events': '{events} 条异动', 'headline.categories': '{categories} 个类目', 'headline.failed': '失败 {failed}', 'headline.finished': '{time} 完成',
  rounds: '含 {count} 轮 · {from} 起',
  loading: '正在读取报告…', failed: '无法读取报告，请确认登录账号或稍后重试。', retry: '重试',
  empty: '没有匹配的商品', round: '采集轮次', allRounds: '全部轮次', latestRound: '最新 · {round}',
  scope: '榜单', allBoards: '全部', search: '搜索商品标题', sort: '排序', delta: '升幅', rank: '名次',
  eventType: '异动类型', filter: '筛选', removeFilter: '移除筛选：{name}',
  layout: '视图', 'layout.list': '列表', 'layout.grid': '网格',
  loaded: '已加载 {loaded} / {total}', loadMoreFailed: '载入失败',
  newEntry: '新进榜', unchanged: '持平',
  'image.alt': '{title} 主图', 'image.open': '放大查看主图', 'image.openNamed': '放大查看 {title} 主图',
  'lightbox.dialog': '商品主图预览', 'lightbox.close': '关闭主图预览',
  'metric.price': '价格', 'metric.pay': '支付 {value}', 'metric.clicks': '点击 {value}', 'metric.orders': '卡片订单 {value}',
  pick: '＋ 候选', picked: '✓ 已候选', addCandidate: '加入候选', removeCandidate: '移出候选',
  askProduct: '追问',
  candidates: '{count} 件候选', candidatesHint: '按商品保存，跨报告保留', manage: '管理', collapse: '收起',
  copyTable: '复制表格', askCandidates: '追问 {count} 件', remove: '移除', addedOn: '{date} 加入',
  candidateAdded: '已加入候选', candidateRemoved: '已移出候选', candidateSaveFailed: '候选没有保存成功，请稍后重试',
  tableCopied: '候选表格已复制，可直接粘贴到飞书或 Excel',
  tableHeader: '商品\t商品 ID\t榜单\t加入时名次\t支付金额区间\t价格\t加入日期\t链接',
  copyFailed: '复制失败，请检查剪贴板权限',
  ask: '追问报告',
  draftOccupied: '主输入框正忙，请处理后再追问', prefillFailed: '无法打开输入框，请重新打开任务后重试',
  prompt: '请基于当前任务中的罗盘报告 #{reportId}（{date} {time}）回答。\n{question}\n查询罗盘工具时请传 reportId="{reportId}"，以这份报告的批次为准。\n\n{format}',
  reportQuestion: '找出本报告中最值得关注的至多 5 个商品：优先看当前名次靠前且升幅大的商品，以及名次靠前的新进榜商品。',
  productQuestion: '分析榜单 {scopeKey} 中的商品「{title}」（商品 ID {productId}）：{question}\n查询商品走势时请传 productId="{productId}"，只讨论这个榜单。',
  'productQuestion.trend': '看最近几轮的名次、支付金额区间、点击和商品卡订单变化，判断是否值得继续观察。',
  'productQuestion.new': '本轮新进榜，看它的名次以及近几轮是否在榜，判断是否值得继续观察。',
  'productQuestion.down': '本轮名次下降，结合近几轮走势判断是否还值得继续观察。',
  candidatesQuestion: '逐个判断下面 {count} 件候选商品是否值得继续观察，查询商品走势时按各自的 productId 传入：\n{list}',
  candidateLine: '- 「{title}」，商品 ID {productId}，榜单 {scopeKey}',
  'format.product': '回答要求：用中文，全文不超过 300 字。\n1. 第一句给结论：继续观察或暂不跟进，加一句理由。\n2. 用一张表列出工具实际返回的观测轮次：时间、名次、支付金额区间，有数据再加点击、商品卡订单、价格；没有观测的轮次不要补。\n3. 最多 3 条要点，每条写成「可能原因：…；依据：…；还需核实：…」。\n4. 最后一句写下一步做什么。\n{rules}',
  'format.list': '回答要求：用中文，全文不超过 400 字。\n1. 先用一张表逐个给结论：商品、榜单、名次变化、支付金额区间、结论（继续观察或暂不跟进）。\n2. 表后最多 3 条要点，每条写成「可能原因：…；依据：…；还需核实：…」。\n3. 最后一句写下一步做什么。\n{rules}',
  'format.rules': '规则：点击、订单、支付金额都是区间，只比较档位高低，不要换算倍数；不要断言流量来源或名次变化的原因，只写“可能”；工具结果里没有的数据写“无数据”，不要推测；某轮标为“新进榜”说明此前不在榜，不能当作连续名次比较。',
  unavailable: '报告不存在或当前账号无权查看，请切换账号。', account: '切换账号', dismiss: '关闭',
  'event.NEW_ENTRY': '新进榜', 'event.RANK_UP_50': '上升 50+', 'event.RANK_UP_100': '上升 100+', 'event.RANK_UP_150': '上升 150+',
}

/** Dictionary keys shared by both languages. */
export type ReportKey = keyof typeof zh

/** English report vocabulary. */
export const en = {
  title: 'Luopan report', open: 'Open full report', events: 'Rank movements', board: 'Board snapshot',
  'card.title': '{lane} movements', 'card.summary': '{events} movements · {categories} secondary categories collected',
  'card.distribution': 'Movements by first-level category', 'card.category': 'First-level category', 'card.count': 'Movements',
  'card.failed': '{failed} categories failed collection', frozen: 'Batch frozen · {time} · Beijing time',
  baseline: '{baseline} baselines · {quiet} unchanged', backlog: 'Includes earlier backlog',
  'headline.events': '{events} movements', 'headline.categories': '{categories} categories', 'headline.failed': '{failed} failed', 'headline.finished': 'finished {time}',
  rounds: '{count} rounds since {from}',
  loading: 'Loading report…', failed: 'Could not load this report. Check your account or retry later.', retry: 'Retry',
  empty: 'No matching products', round: 'Collection round', allRounds: 'All rounds', latestRound: 'Latest · {round}',
  scope: 'Board', allBoards: 'All', search: 'Search product titles', sort: 'Sort', delta: 'Climb', rank: 'Rank',
  eventType: 'Movement type', filter: 'Filter', removeFilter: 'Remove filter: {name}',
  layout: 'Layout', 'layout.list': 'List', 'layout.grid': 'Grid',
  loaded: '{loaded} / {total} loaded', loadMoreFailed: 'Could not load more',
  newEntry: 'New entry', unchanged: 'No change',
  'image.alt': '{title} image', 'image.open': 'Enlarge product image', 'image.openNamed': 'Enlarge {title} image',
  'lightbox.dialog': 'Product image preview', 'lightbox.close': 'Close product image preview',
  'metric.price': 'Price', 'metric.pay': 'Pay {value}', 'metric.clicks': 'Clicks {value}', 'metric.orders': 'Card orders {value}',
  pick: '+ Pick', picked: '✓ Picked', addCandidate: 'Add to candidates', removeCandidate: 'Remove from candidates',
  askProduct: 'Ask',
  candidates: '{count} candidates', candidatesHint: 'Saved per product across reports', manage: 'Manage', collapse: 'Collapse',
  copyTable: 'Copy table', askCandidates: 'Ask about {count}', remove: 'Remove', addedOn: 'Added {date}',
  candidateAdded: 'Added to candidates', candidateRemoved: 'Removed from candidates', candidateSaveFailed: 'Could not save the candidate. Try again later.',
  tableCopied: 'Candidate table copied; paste it into a sheet',
  tableHeader: 'Product\tProduct ID\tBoard\tRank when picked\tPayment band\tPrice\tPicked on\tLink',
  copyFailed: 'Copy failed. Check clipboard access.',
  ask: 'Ask about report',
  draftOccupied: 'The main input is busy. Resolve it before asking.', prefillFailed: 'Could not open the input. Reopen the task and try again.',
  prompt: 'Answer using Luopan report #{reportId} in this task ({date} {time}).\n{question}\nPass reportId="{reportId}" to Luopan tools to query this report’s frozen batch.\n\n{format}',
  reportQuestion: 'Find at most 5 products in this report that deserve attention: favor products ranked high that also climbed far, and new entries ranked high.',
  productQuestion: 'Analyze product "{title}" (product ID {productId}) on board {scopeKey}: {question}\nPass productId="{productId}" when querying its trend, and discuss only this board.',
  'productQuestion.trend': 'Review its rank, payment band, clicks, and product-card orders across recent rounds, and decide whether to keep watching it.',
  'productQuestion.new': 'It entered the board this round. Review its rank and whether it was ranked in recent rounds, and decide whether to keep watching it.',
  'productQuestion.down': 'Its rank dropped this round. Review its recent trend and decide whether it is still worth watching.',
  candidatesQuestion: 'For each of these {count} candidates, decide whether to keep watching it; pass each productId when querying its trend:\n{list}',
  candidateLine: '- "{title}", product ID {productId}, board {scopeKey}',
  'format.product': 'Answer format: at most 300 words.\n1. Open with the verdict — keep watching or drop for now — plus one reason.\n2. One table of the rounds the tools actually returned: time, rank, payment band, and clicks, card orders, and price when present; do not fill in rounds without observations.\n3. At most 3 points, each written as "Possible cause: …; Evidence: …; Still to verify: …".\n4. Close with one sentence on the next step.\n{rules}',
  'format.list': 'Answer format: at most 400 words.\n1. Start with one table giving each product a verdict: product, board, rank change, payment band, verdict (keep watching or drop for now).\n2. After the table, at most 3 points, each written as "Possible cause: …; Evidence: …; Still to verify: …".\n3. Close with one sentence on the next step.\n{rules}',
  'format.rules': 'Rules: clicks, orders, and payments are bands — compare bands only, never compute multiples; do not assert traffic sources or why ranks changed, only say "possibly"; write "no data" for anything the tool results lack instead of guessing; a round marked "new entry" means the product was off the board before, so do not compare it as a continuous rank.',
  unavailable: 'This report is missing or unavailable to this account. Switch accounts to continue.', account: 'Switch account', dismiss: 'Close',
  'event.NEW_ENTRY': 'New entry', 'event.RANK_UP_50': 'Climbed 50+', 'event.RANK_UP_100': 'Climbed 100+', 'event.RANK_UP_150': 'Climbed 150+',
} satisfies Record<ReportKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Report reading and explicit follow-up actions. */
    luopanReport: ReportKey
  }
}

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
