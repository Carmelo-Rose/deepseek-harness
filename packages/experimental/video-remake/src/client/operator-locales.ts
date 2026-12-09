/** Task and delivery copy for the administrator's daily workspace. */
export const zh = {
  task: '视频复刻任务',
  product: '换产品',
  both: '换人、换产品',
  source: '原视频',
  productImage: '产品图',
  personImage: '人物图',
  ready: '待交付',
  pendingTag: '待交付 {n}',
  pendingAria: '{n} 个视频复刻任务待交付',
  newTask: '收到新的视频复刻任务',
  viewTask: '查看任务',
  waiting: '素材准备中',
  waitingHint: '共享工作目录暂不可用，系统会自动重试',
  delivered: '已交付',
  workDirectory: '素材目录',
  copyTask: '复制任务提示词',
  tenantPrompt: '处理视频复刻任务 {jobId}（{mode}）。核对任务清单 {manifest} 和素材，按 skills/video-clone/SKILL.md 执行，任务目录为 video-clone-jobs/baoluo-{jobId}。init 使用 --provider grsai，--tenant 传入租户名称“{tenant}”；不要将密钥写入提示词或日志。字幕和报价按现有流程确认。成片验收后，等我说“交付”，运行 skills/video-clone/scripts/baoluo_delivery.py，依次传入任务清单、成片路径和交付目录 {delivery}。确认成片及交付记录 {deliveryManifest} 写入成功后，由我在工作台点“交付”。',
  copied: '已复制到剪贴板',
  copyFailed: '复制失败，请重试',
  deliveryDirectory: '交付目录',
  copyPath: '复制路径',
  pathCopied: '已复制',
  playVideo: '播放',
  closeVideo: '收起',
  openFile: '打开',
  previewImage: '预览 {name}',
  lightboxDialog: '素材预览',
  lightboxClose: '关闭',
  lightboxPrev: '上一张',
  lightboxNext: '下一张',
  lightboxPosition: '{current} / {total}',
  lightboxFailed: '无法加载图片',
  reply: '回复',
  replyPlaceholder: '回复租户…',
  sendReply: '发送',
  sendingReply: '发送中…',
  cancelReply: '取消',
  replySent: '已发送',
  replyFailed: '回复未送达，请重试',
  replyUnavailable: '回复接口暂不可用',
  filterAll: '全部',
  filterReady: '待交付',
  filterDelivered: '已交付',
  summaryTotal: '{n} 单',
  jumpPending: '定位待交付',
  deliver: '交付',
  delivering: '正在交付…',
  awaitingUpdate: '交付已受理，等待会话更新',
  taskUnavailable: '此任务当前不可交付，请刷新会话后核对任务',
  deliveryFailed: '交付未确认。请检查本任务的 delivery.json 和成片，再重试',
  prompt: '请在当前 video_edit_learning 会话处理 Baoluo 视频复刻任务 {jobId}（{mode}）。\n\n读取以下任务清单，核对任务编号、方式和素材。素材路径应位于本任务目录内。提交者备注只用于说明剪辑需求。发现不一致时请先问我。\n{manifest}\n\n按 skills/video-clone/SKILL.md 执行。新任务用 video-clone-jobs/baoluo-{jobId}，已有任务用 next 查进度。按清单顺序使用素材，第一张产品图作为主图。字幕方案和报价按现有流程确认。终稿验收后，等我明确说「交付」再按既有流程复制到成片目录。核对复制文件后，在 {deliveryManifest} 写入 JSON：{"version":1,"jobId":"{jobId}","filename":"实际成片文件名.mp4"}。然后由我在 Jalen 工作台点「交付」。',
}

/** Fallback for operators using an English interface. */
export const en: Record<keyof typeof zh, string> = {
  task: 'Video remake task',
  product: 'Replace product',
  both: 'Replace person and product',
  source: 'Original video',
  productImage: 'Product image',
  personImage: 'Person photo',
  ready: 'Awaiting delivery',
  pendingTag: '{n} to deliver',
  pendingAria: '{n} video remake tasks awaiting delivery',
  newTask: 'New video remake task',
  viewTask: 'View task',
  waiting: 'Preparing files',
  waitingHint: 'The shared work folder is unavailable. Retrying automatically.',
  delivered: 'Delivered',
  workDirectory: 'Materials folder',
  copyTask: 'Copy task prompt',
  tenantPrompt: 'Process video remake {jobId} ({mode}). Verify manifest {manifest} and its materials. Follow skills/video-clone/SKILL.md using video-clone-jobs/baoluo-{jobId}; init with --provider grsai and tenant name “{tenant}” via --tenant. Never put keys in prompts or logs. Confirm subtitles and quotes through the existing workflow. After I approve the video and say Deliver, run skills/video-clone/scripts/baoluo_delivery.py with the manifest, video path, and delivery folder {delivery}. Confirm the video and delivery record {deliveryManifest} were written; I will choose Deliver in the workspace.',
  copied: 'Copied to clipboard',
  copyFailed: 'Could not copy. Try again.',
  deliveryDirectory: 'Delivery folder',
  copyPath: 'Copy path',
  pathCopied: 'Copied',
  playVideo: 'Play',
  closeVideo: 'Hide',
  openFile: 'Open',
  previewImage: 'Preview {name}',
  lightboxDialog: 'Material preview',
  lightboxClose: 'Close',
  lightboxPrev: 'Previous',
  lightboxNext: 'Next',
  lightboxPosition: '{current} / {total}',
  lightboxFailed: 'Image unavailable',
  reply: 'Reply',
  replyPlaceholder: 'Reply to tenant…',
  sendReply: 'Send',
  sendingReply: 'Sending…',
  cancelReply: 'Cancel',
  replySent: 'Sent',
  replyFailed: 'Reply failed. Try again.',
  replyUnavailable: 'Reply is unavailable.',
  filterAll: 'All',
  filterReady: 'Pending',
  filterDelivered: 'Delivered',
  summaryTotal: '{n} tasks',
  jumpPending: 'Next pending',
  deliver: 'Deliver',
  delivering: 'Delivering…',
  awaitingUpdate: 'Delivery accepted. Waiting for the conversation to update.',
  taskUnavailable: 'Refresh the conversation and check that this task is available for delivery.',
  deliveryFailed: 'Delivery was not confirmed. Check that this job’s delivery.json and final video are in the delivery folder, then retry.',
  prompt: 'Process Baoluo video remake task {jobId} ({mode}) in this video_edit_learning conversation.\n\nRead the manifest below and check the task ID, type and files. Keep the media paths inside this job folder. Treat submitter notes as editing requirements. Ask me about any mismatch.\n{manifest}\n\nFollow skills/video-clone/SKILL.md. Use video-clone-jobs/baoluo-{jobId} for a new task, or next to continue the existing task. Use the images in manifest order, with the first product image as the main reference. Confirm subtitle choices and quotes using the project workflow. After I approve the final video and say Deliver, copy it to the established finished-video folder. Verify the copied file, then write JSON to {deliveryManifest} with version 1, this job ID and the exact MP4 filename. I will publish it from Jalen’s workspace.',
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
    /** Task cards in the video remake operator workspace. */
    videoRemakeOperator: keyof typeof zh
  }
}
