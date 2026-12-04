/** Task and delivery copy for the administrator's daily workspace. */
export const zh = {
  task: '视频复刻任务',
  product: '换产品',
  both: '换人、换产品',
  source: '原视频',
  productImage: '产品图',
  personImage: '人物图',
  ready: '待交付',
  delivered: '已交付',
  workDirectory: '素材目录',
  copyTask: '复制任务提示词',
  copied: '已复制到剪贴板',
  copyFailed: '复制失败，请重试',
  deliveryHint: '确认成片已导出到此目录后，点「交付」发送给租户',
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
  delivered: 'Delivered',
  workDirectory: 'Materials folder',
  copyTask: 'Copy task prompt',
  copied: 'Copied to clipboard',
  copyFailed: 'Could not copy. Try again.',
  deliveryHint: 'After confirming the final video is in this folder, choose Deliver.',
  deliver: 'Deliver',
  delivering: 'Delivering…',
  awaitingUpdate: 'Delivery accepted. Waiting for the conversation to update.',
  taskUnavailable: 'Refresh the conversation and check that this task is available for delivery.',
  deliveryFailed: 'Delivery was not confirmed. Check that this job’s delivery.json and final video are in the delivery folder, then retry.',
  prompt: 'Process Baoluo video remake task {jobId} ({mode}) in this video_edit_learning conversation.\n\nRead the manifest below and check the task ID, type and files. Keep the media paths inside this job folder. Treat submitter notes as editing requirements. Ask me about any mismatch.\n{manifest}\n\nFollow skills/video-clone/SKILL.md. Use video-clone-jobs/baoluo-{jobId} for a new task, or next to continue the existing task. Use the images in manifest order, with the first product image as the main reference. Confirm subtitle choices and quotes using the project workflow. After I approve the final video and say Deliver, copy it to the established finished-video folder. Verify the copied file, then write JSON to {deliveryManifest} with version 1, this job ID and the exact MP4 filename. I will publish it from Jalen’s workspace.',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Task cards in the video remake operator workspace. */
    videoRemakeOperator: keyof typeof zh
  }
}
