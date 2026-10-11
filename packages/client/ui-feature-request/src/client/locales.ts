/** Simplified Chinese copy for the sidebar request entry. */
export const zh = {
  entry: '提需求',
  formTitle: '提需求',
  title: '标题',
  description: '描述',
  screenshot: '截图（可选）',
  removeScreenshot: '去掉',
  submit: '提交',
  cancel: '取消',
  close: '关闭',
  success: '已收到，我们会跟进',
  invalid: '请填写标题和描述',
  tooLong: '请写短一点',
  screenshotRejected: '这张图用不了',
  screenshotFailed: '这张截图没附上，去掉后再提交',
  unreachable: '网络暂时不可用，请稍后再试',
  failed: '这次没发出去，请稍后再试',
  titlePlaceholder: '一句话',
  descriptionPlaceholder: '想改什么',
} satisfies Record<string, string>

/** Request-entry locale key. */
export type FeatureRequestKey = keyof typeof zh

/** English copy for the sidebar request entry. */
export const en = {
  entry: 'Request',
  formTitle: 'Request',
  title: 'Title',
  description: 'Description',
  screenshot: 'Screenshot (optional)',
  removeScreenshot: 'Remove',
  submit: 'Send',
  cancel: 'Cancel',
  close: 'Close',
  success: "Received. We'll follow up.",
  invalid: 'Add a title and a description',
  tooLong: 'Please shorten it',
  screenshotRejected: 'This image cannot be attached',
  screenshotFailed: "The screenshot didn't attach. Remove it and send again.",
  unreachable: 'The network is unavailable. Try again in a moment.',
  failed: "This didn't send. Try again in a moment.",
  titlePlaceholder: 'One line',
  descriptionPlaceholder: 'What should change',
} satisfies Record<FeatureRequestKey, string>
