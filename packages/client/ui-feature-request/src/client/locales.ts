/** Locale-owned feature request copy. */
/** Simplified Chinese dictionary; owns the complete key set. */
export const zh = {
  entry: '提需求', title: '需求标题', description: '需求描述', close: '关闭', submit: '提交需求', submitting: '正在提交…',
  titleHint: '例如：商品套图支持批量导出', descriptionHint: '例如：希望一次选中多个商品，直接批量导出全部套图，不用逐个下载',
  success: '需求已创建', view: '查看 GitHub Issue',
  recover: '恢复编辑', reconcile: '我已核对项目 GitHub Issues，将只提交新的需求。恢复编辑保留原文，不会自动提交或重试原请求',
  'error.invalid': '请填写标题和描述，并检查长度限制',
  'error.unavailable': '此入口暂不可用，内容已保留，请联系服务管理员',
  'error.limited': '提交过于频繁或服务已达上限，内容已保留，请稍后重试',
  'error.upstream': 'GitHub 未接受提交，内容已保留，请稍后重试',
  'error.network': '连接中断，内容已保留。请用原内容重试以确认结果',
  'error.unknown': '无法确认是否已创建 Issue，内容已保留。请先检查项目 GitHub Issues，勿重复提交',
  'error.conflict': '本次提交内容与原请求不一致，请联系服务管理员确认结果',
} satisfies Record<string, string>

/** Keys used by the feature request locale namespace. */
export type FeatureRequestKey = keyof typeof zh

/** English dictionary checked against the Chinese key set. */
export const en = {
  entry: 'Request a feature', title: 'Request title', description: 'Request description', close: 'Close', submit: 'Submit request', submitting: 'Submitting…',
  titleHint: 'e.g. Batch export for product image sets', descriptionHint: 'e.g. I would like to select several products and export all their image sets at once instead of downloading one by one',
  success: 'Request created', view: 'View GitHub Issue',
  recover: 'Resume editing', reconcile: 'I have checked the project GitHub Issues and will submit only a new request. Resuming editing retains the content and does not submit or retry the original request automatically.',
  'error.invalid': 'Enter a title and description within the length limits.',
  'error.unavailable': 'Requests are currently unavailable. Your content is retained; contact the service administrator.',
  'error.limited': 'Too many submissions or the service is at capacity. Your content is retained; try again later.',
  'error.upstream': 'GitHub rejected the submission. Your content is retained; try again later.',
  'error.network': 'The connection was interrupted. Your content is retained; retry the same content to confirm the result.',
  'error.unknown': 'Issue creation could not be confirmed. Your content is retained; check the project GitHub Issues before submitting again.',
  'error.conflict': 'The content differs from the original request. Contact the service administrator to confirm the result.',
} satisfies Record<FeatureRequestKey, string>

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
