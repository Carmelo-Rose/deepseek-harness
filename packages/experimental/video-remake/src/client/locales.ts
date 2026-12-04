/** Baoluo video remake controls and delivery labels. */
export const zh = {
  title: '视频复刻',
  close: '关闭',
  product: '换产品',
  both: '换人、换产品',
  mode: '复刻方式',
  source: '原视频',
  productImage: '产品图',
  personImage: '人物图',
  notes: '补充要求（选填）',
  submit: '提交复刻',
  submitting: '正在提交…',
  failed: '提交未确认，请重试',
  notAvailable: '当前会话不可提交复刻任务，请重新打开后重试',
  processing: '处理中',
  processed: '已交付',
  processingHint: '交付后，可在此会话查看成片路径',
  copy: '复制路径',
  copied: '已复制',
  copyFailed: '复制失败，请选中路径手动复制',
}

/** English fallback for workspaces using another interface language. */
export const en: Record<keyof typeof zh, string> = {
  title: 'Video remake',
  close: 'Close',
  product: 'Replace product',
  both: 'Replace person and product',
  mode: 'Remake type',
  source: 'Original video',
  productImage: 'Product images',
  personImage: 'Reference photos of the person',
  notes: 'Additional instructions (optional)',
  submit: 'Submit remake',
  submitting: 'Submitting…',
  failed: 'Could not confirm the request. Try again.',
  notAvailable: 'Reopen this conversation to submit a remake.',
  processing: 'Processing',
  processed: 'Delivered',
  processingHint: 'The delivery path will appear in this conversation.',
  copy: 'Copy path',
  copied: 'Copied',
  copyFailed: 'Could not copy the path. Select it to copy manually.',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Manual video remake intake and delivery. */
    videoRemake: keyof typeof zh
  }
}
