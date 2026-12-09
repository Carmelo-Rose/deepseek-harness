/** Baoluo video remake controls and delivery labels. */
export const zh = {
  title: '视频复刻',
  backToGeneration: '返回视频生成',
  product: '换产品',
  both: '换人、换产品',
  bothShort: '换人、换产品',
  productDetails: '使用原视频与产品图',
  bothDetails: '使用原视频、产品图与人物图',
  materials: '复刻素材',
  source: '原视频',
  productImage: '产品图',
  personImage: '人物图',
  notes: '补充要求（选填）',
  add: '添加文件',
  remove: '移除{label}',
  fileCount: '{name} + {n}',
  videoType: '请选择非空的 MP4、MOV 或 WebM 视频',
  imageType: '请选择非空的 JPG、PNG、WebP 或 AVIF 图片',
  tooManyFiles: '最多可添加 16 个文件',
  oneVideo: '请选择一个原视频',
  chooseImageRole: '请等待图片识别完成或处理识别失败的图片',
  classifying: '正在识别图片',
  classificationFailed: '识别失败，可重试或指定槽位',
  retryClassification: '重试识别',
  moveToProduct: '移到产品图',
  moveToPerson: '移到人物图',
  cancelDrop: '取消',
  selectMode: '请先选择复刻方式',
  missingFiles: '请添加所选复刻方式需要的素材',
  looseFiles: '请移除普通附件，再通过上方素材位添加复刻文件',
  notesTooLong: '补充要求最多 4000 个字符',
  failed: '提交未确认，请重试',
  notAvailable: '当前会话不可提交复刻任务，请重新打开后重试',
  processing: '处理中',
  processed: '已交付',
  processingHint: '交付后，可在此会话查看成片',
  stepSubmitted: '已提交',
  stepProcessing: '制作中',
  stepDelivered: '已交付',
  operatorReply: '管理员回复',
  deliveryFolder: '成片目录',
  delivered: '视频复刻已交付',
  unreadDelivery: '有未查看的视频复刻交付',
  viewDelivery: '查看交付',
  playPreview: '播放预览',
  retryPreview: '重试预览',
  previewUnavailable: '暂时无法预览，可以复制路径查看成片。',
  copy: '复制路径',
  copied: '已复制',
  copyFailed: '复制失败，请选中路径手动复制',
}

/** English fallback for workspaces using another interface language. */
export const en: Record<keyof typeof zh, string> = {
  title: 'Video remake',
  backToGeneration: 'Back to video generation',
  product: 'Replace product',
  both: 'Replace person and product',
  bothShort: 'Person + product',
  productDetails: 'Original video and product images',
  bothDetails: 'Video + product + person photos',
  materials: 'Remake materials',
  source: 'Original video',
  productImage: 'Product images',
  personImage: 'Person photos',
  notes: 'Additional instructions (optional)',
  add: 'Add files',
  remove: 'Remove {label}',
  fileCount: '{name} + {n}',
  videoType: 'Choose a non-empty MP4, MOV, or WebM video.',
  imageType: 'Choose a non-empty JPG, PNG, WebP, or AVIF image.',
  tooManyFiles: 'You can add up to 16 files.',
  oneVideo: 'Choose one original video.',
  chooseImageRole: 'Wait for image identification or resolve failed images.',
  classifying: 'Identifying image',
  classificationFailed: 'Identification failed. Retry or choose a slot.',
  retryClassification: 'Retry identification',
  moveToProduct: 'Move to product images',
  moveToPerson: 'Move to person photos',
  cancelDrop: 'Cancel',
  selectMode: 'Choose a remake type first.',
  missingFiles: 'Add the materials required for this remake type.',
  looseFiles: 'Remove ordinary attachments, then add remake files in the slots above.',
  notesTooLong: 'Additional instructions can be up to 4,000 characters.',
  failed: 'Could not confirm the request. Try again.',
  notAvailable: 'Reopen this conversation to submit a remake.',
  processing: 'Processing',
  processed: 'Delivered',
  processingHint: 'The finished video will appear in this conversation.',
  stepSubmitted: 'Submitted',
  stepProcessing: 'In progress',
  stepDelivered: 'Delivered',
  operatorReply: 'Operator reply',
  deliveryFolder: 'Folder',
  delivered: 'Video remake delivered',
  unreadDelivery: 'Unread video remake delivery',
  viewDelivery: 'View delivery',
  playPreview: 'Play preview',
  retryPreview: 'Retry preview',
  previewUnavailable: 'Preview is unavailable. Copy the path to open the finished video.',
  copy: 'Copy path',
  copied: 'Copied',
  copyFailed: 'Could not copy the path. Select it to copy manually.',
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

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Manual video remake intake and delivery. */
    videoRemake: keyof typeof zh
  }
}
