/** Localized copy for report cards, recommendation cards, category navigation, product details, and the report follow-up. */
export const zh = {
  title: '罗盘报告', open: '查看完整报告', events: '异动明细', board: '榜单快照',
  'card.title': '{lane}异动', 'card.summary': '{events} 条异动 · 覆盖 {categories} 个二级类目',
  'card.distribution': '一级类目异动分布', 'card.category': '一级类目', 'card.count': '异动数',
  'card.failed': '{failed} 个类目采集异常', frozen: '批次冻结 · {time} · 北京时间',
  loading: '正在读取报告…', failed: '无法读取报告，请确认登录账号或稍后重试。', retry: '重试',
  empty: '没有匹配的商品', round: '采集轮次', allRounds: '全部轮次', latestRound: '最新 · {round}',
  categories: '品类', allBoards: '全部', allCategories: '全部品类', search: '搜索商品标题', sort: '排序', delta: '升幅', rank: '名次',
  eventType: '异动类型', filter: '筛选', removeFilter: '移除筛选：{name}',
  layout: '视图', 'layout.list': '列表', 'layout.grid': '网格',
  loaded: '已加载 {loaded} / {total}', loadMoreFailed: '载入失败',
  newEntry: '新进榜', unchanged: '持平',
  'image.alt': '{title} 主图', 'image.open': '放大查看主图', 'image.openNamed': '放大查看 {title} 主图',
  'lightbox.dialog': '商品主图预览', 'lightbox.close': '关闭主图预览',
  'metric.price': '价格',
  details: '详情', 'detail.shop': '店铺', 'detail.pay': '支付金额', 'detail.category': '类目',
  'detail.clicks': '点击', 'detail.orders': '卡片订单',
  ask: '追问报告',
  draftOccupied: '主输入框正忙，请处理后再追问', prefillFailed: '无法打开输入框，请重新打开任务后重试',
  prompt: '请基于当前任务中的罗盘报告 #{reportId}（{date} {time}）回答。\n{question}\n查询罗盘工具时请传 reportId="{reportId}"，以这份报告的批次为准。\n\n{format}',
  reportQuestion: '找出本报告中最值得关注的至多 5 个商品：优先看当前名次靠前且升幅大的商品，以及名次靠前的新进榜商品。',
  'format.list': '回答要求：用中文，全文不超过 400 字。\n1. 先用一张表逐个给结论：商品、榜单、名次变化、支付金额区间、结论（继续观察或暂不跟进）。\n2. 表后最多 3 条要点，每条写成「可能原因：…；依据：…；还需核实：…」。\n3. 最后一句写下一步做什么。\n{rules}',
  'format.rules': '规则：点击、订单、支付金额都是区间，只比较档位高低，不要换算倍数；不要断言流量来源或名次变化的原因，只写“可能”；工具结果里没有的数据写“无数据”，不要推测；某轮标为“新进榜”说明此前不在榜，不能当作连续名次比较。',
  unavailable: '报告不存在或当前账号无权查看，请切换账号。', account: '切换账号', dismiss: '关闭',
  'event.NEW_ENTRY': '新进榜', 'event.RANK_UP_50': '上升 50+', 'event.RANK_UP_100': '上升 100+', 'event.RANK_UP_150': '上升 150+',
  'picks.title': 'AI选品 · {category} · {total} 款', 'picks.revision': '更新版',
  'picks.window': '榜单 {window}', 'picks.loading': '正在读取AI选品…', 'picks.failed': '无法读取AI选品。',
  'picks.hint': '点一款，在右侧看完整核查', 'picks.more': '再显示 {count} 款',
  'picks.col.product': '商品', 'picks.col.price': '抖音价', 'picks.col.buy': '拿货', 'picks.col.multiple': '倍数', 'picks.fact.filmable': '能拍',
  'picks.buyLead': '≈{price}', 'picks.buyMissing': '未找到', 'picks.buyUnconfirmed': '未确认',
  'picks.panelTitle': 'AI选品', 'picks.panelHeading': 'AI选品 · {category} · {total} 款',
  'picks.prev': '上一款', 'picks.next': '下一款', 'picks.position': '{index} / {total}', 'picks.empty': '这张选品表没有商品。',
  'picks.openCompass': '在罗盘查看', 'picks.openLead': '打开 1688 线索', 'picks.openLeadPrice': '1688 最低线索 ¥{price}',
  'picks.reason': '判断理由', 'picks.grade': '同款判断：{grade}',
  'picks.section.source': '1688 货源', 'picks.section.market': '市场数据', 'picks.section.basis': '核查原文',
  'picks.link.offer': '1688 商品', 'picks.link.search': '1688 图搜', 'picks.link.compass': '罗盘', 'picks.link.douyin': '抖音', 'picks.link.other': '链接',
  'picks.orders': '成交件数', 'picks.rank': '名次变化', 'picks.peers': '同行家数', 'picks.review': '好评率', 'picks.season': '季节',
  'picks.filmableFull': '能不能拍', 'picks.source': '1688 核查', 'picks.dataDate': '数据日期', 'picks.evidence': '证据备注',
}

/** Dictionary keys shared by both languages. */
export type ReportKey = keyof typeof zh

/** English report vocabulary. */
export const en = {
  title: 'Luopan report', open: 'Open full report', events: 'Rank movements', board: 'Board snapshot',
  'card.title': '{lane} movements', 'card.summary': '{events} movements · {categories} secondary categories collected',
  'card.distribution': 'Movements by first-level category', 'card.category': 'First-level category', 'card.count': 'Movements',
  'card.failed': '{failed} categories failed collection', frozen: 'Batch frozen · {time} · Beijing time',
  loading: 'Loading report…', failed: 'Could not load this report. Check your account or retry later.', retry: 'Retry',
  empty: 'No matching products', round: 'Collection round', allRounds: 'All rounds', latestRound: 'Latest · {round}',
  categories: 'Categories', allBoards: 'All', allCategories: 'All categories', search: 'Search product titles', sort: 'Sort', delta: 'Climb', rank: 'Rank',
  eventType: 'Movement type', filter: 'Filter', removeFilter: 'Remove filter: {name}',
  layout: 'Layout', 'layout.list': 'List', 'layout.grid': 'Grid',
  loaded: '{loaded} / {total} loaded', loadMoreFailed: 'Could not load more',
  newEntry: 'New entry', unchanged: 'No change',
  'image.alt': '{title} image', 'image.open': 'Enlarge product image', 'image.openNamed': 'Enlarge {title} image',
  'lightbox.dialog': 'Product image preview', 'lightbox.close': 'Close product image preview',
  'metric.price': 'Price',
  details: 'Details', 'detail.shop': 'Shop', 'detail.pay': 'Payment band', 'detail.category': 'Category',
  'detail.clicks': 'Clicks', 'detail.orders': 'Card orders',
  ask: 'Ask about report',
  draftOccupied: 'The main input is busy. Resolve it before asking.', prefillFailed: 'Could not open the input. Reopen the task and try again.',
  prompt: 'Answer using Luopan report #{reportId} in this task ({date} {time}).\n{question}\nPass reportId="{reportId}" to Luopan tools to query this report’s frozen batch.\n\n{format}',
  reportQuestion: 'Find at most 5 products in this report that deserve attention: favor products ranked high that also climbed far, and new entries ranked high.',
  'format.list': 'Answer format: at most 400 words.\n1. Start with one table giving each product a verdict: product, board, rank change, payment band, verdict (keep watching or drop for now).\n2. After the table, at most 3 points, each written as "Possible cause: …; Evidence: …; Still to verify: …".\n3. Close with one sentence on the next step.\n{rules}',
  'format.rules': 'Rules: clicks, orders, and payments are bands — compare bands only, never compute multiples; do not assert traffic sources or why ranks changed, only say "possibly"; write "no data" for anything the tool results lack instead of guessing; a round marked "new entry" means the product was off the board before, so do not compare it as a continuous rank.',
  unavailable: 'This report is missing or unavailable to this account. Switch accounts to continue.', account: 'Switch account', dismiss: 'Close',
  'event.NEW_ENTRY': 'New entry', 'event.RANK_UP_50': 'Climbed 50+', 'event.RANK_UP_100': 'Climbed 100+', 'event.RANK_UP_150': 'Climbed 150+',
  'picks.title': 'AI picks · {category} · {total} products', 'picks.revision': 'Updated',
  'picks.window': 'Board {window}', 'picks.loading': 'Loading AI picks…', 'picks.failed': 'Could not load these AI picks.',
  'picks.hint': 'Choose a product to read its full check on the right', 'picks.more': 'Show {count} more',
  'picks.col.product': 'Product', 'picks.col.price': 'Douyin', 'picks.col.buy': 'Cost', 'picks.col.multiple': 'Markup', 'picks.fact.filmable': 'Filmable',
  'picks.buyLead': '≈{price}', 'picks.buyMissing': 'Not found', 'picks.buyUnconfirmed': 'Unconfirmed',
  'picks.panelTitle': 'AI picks', 'picks.panelHeading': 'AI picks · {category} · {total}',
  'picks.prev': 'Previous', 'picks.next': 'Next', 'picks.position': '{index} / {total}', 'picks.empty': 'This sheet has no products.',
  'picks.openCompass': 'Open in Luopan', 'picks.openLead': 'Open 1688 lead', 'picks.openLeadPrice': 'Cheapest 1688 lead ¥{price}',
  'picks.reason': 'Why', 'picks.grade': 'Same-product check: {grade}',
  'picks.section.source': '1688 sourcing', 'picks.section.market': 'Market data', 'picks.section.basis': 'Check notes',
  'picks.link.offer': '1688 offer', 'picks.link.search': '1688 image search', 'picks.link.compass': 'Luopan', 'picks.link.douyin': 'Douyin', 'picks.link.other': 'Link',
  'picks.orders': 'Orders', 'picks.rank': 'Rank change', 'picks.peers': 'Peer sellers', 'picks.review': 'Positive rate', 'picks.season': 'Season',
  'picks.filmableFull': 'Filmable', 'picks.source': '1688 check', 'picks.dataDate': 'Data date', 'picks.evidence': 'Evidence',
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
