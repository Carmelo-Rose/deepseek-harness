/** Simplified Chinese dictionary (key-set source of truth). */
export const zh = {
  'models.label': '视频模型',
  'models.choose': '请选择模型',
  'models.unknown': '未记录模型',
  'models.unavailable': '视频模型暂不可用，请确认服务已配置后重试',
  'models.retry': '重新加载',
  'parameters.invalid': '请检查当前模型支持的比例、分辨率和时长',
  'duration.choose': '请选择时长',
  'materials.unsupported': '当前模型不支持这种素材方式，素材已保留，请切换模型或重新选择素材',
  'materials.exclusive': '首尾帧、参考视频不能与独立音频同时使用，请清空音频链接',
  'materials.tooManyImages': '当前模型最多支持 {n} 张参考图片，请移除多余图片',
  'materials.framesRequired': '请添加恰好两张图片，并分别指定首帧和尾帧',
  'materials.videoRequired': '请添加一个 MP4 参考视频和可选参考图片',
  'materials.audioInvalid': '请填写最多 {n} 个有效的 HTTP 或 HTTPS 音频链接',
  'materials.add': '添加素材',
  'submit.modeChanged': '所选工具已切换，请重新选择后发送',
  'title': '生成视频',
  'chip.label': '视频生成',
  'composer.beta': '实验',
  'running': '生成中',
  'waiting': '视频生成通常需要几分钟。你可以切换到其他会话，完成后回到这里播放或下载。',
  'ready': '已生成',
  'stopped': '已停止',
  'error': '生成失败',
  'stoppedHint': '已停止等待结果，服务商的任务可能仍在运行。再次生成会创建新的任务',
  'errorHint': '未能完成本次生成，请检查描述或稍后重试。',
  'inspect': '检查',
  'details': '查看完整提示词',
  'download': '下载 MP4',
  'playbackError': '视频暂时无法播放，你仍可尝试下载文件。',
  'meta': '{duration} 秒 · {resolution} · {orientation}',
  'composer.open': '打开生成视频模式',
  'composer.close': '退出生成视频模式',
  'composer.orientation': '画幅',
  'composer.resolution': '视频分辨率',
  'composer.duration': '视频时长',
  'composer.seconds': '{n} 秒',
  'composer.settings': '视频生成设置',
  'composer.placeholder': '描述主体、动作、场景、运镜和声音…',
  'submit.promptRequired': '请先填写视频描述',
  'submit.imagesOnly': '生成视频仅支持图片附件，请移除其他文件',
  'remake.notice': '这是仿拍预览，请检查头戴帽子与商品图一致，手持商品保持原样；口型待审片。',
  'submit.unavailable': '会话暂时不可用，请重新打开后再试',
  'submit.failed': '未能确认视频请求，请先查看当前任务再重试',
  'stop': '停止等待',
  'stopFailed': '未能停止等待，请稍后再试',
  'errorDetails': '查看错误详情',
  'handoff': '用此提示词生成视频',
  'editAgain': '重新编辑',
  'editHint': '确认后发送才会再次生成',
} satisfies Record<string, string>

/** Locale key union owned by this package. */
export type GenerateVideoKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Generate-video result card copy. */
    generateVideo: GenerateVideoKey
  }
}

/** English dictionary, checked against the Chinese key set. */
export const en: Record<GenerateVideoKey, string> = {
  'models.label': 'Video model',
  'models.choose': 'Choose a model',
  'models.unknown': 'Model not recorded',
  'models.unavailable': 'Video models are unavailable. Check the service configuration and reload.',
  'models.retry': 'Reload models',
  'parameters.invalid': 'Check the ratio, resolution and duration supported by this model.',
  'duration.choose': 'Choose a duration',
  'materials.unsupported': 'This model does not support these materials. They are retained; change the model or select different materials.',
  'materials.exclusive': 'Frames and reference videos cannot accompany separate audio links. Clear the audio links first.',
  'materials.tooManyImages': 'This model accepts up to {n} images. Remove extra images.',
  'materials.framesRequired': 'Attach exactly two images and assign distinct first and last frames.',
  'materials.videoRequired': 'Attach one MP4 reference video and optional images.',
  'materials.audioInvalid': 'Enter up to {n} valid HTTP or HTTPS audio links.',
  'materials.add': 'Add materials',
  'submit.modeChanged': 'The selected tool changed. Select it again and resend.',
  'title': 'Generate video',
  'chip.label': 'Generate video',
  'composer.beta': 'Beta',
  'running': 'Generating',
  'waiting': 'Video generation usually takes a few minutes. You can switch to another chat and return here to play or download the result.',
  'ready': 'Generated',
  'stopped': 'Stopped',
  'error': 'Generation failed',
  'stoppedHint': 'Stopped waiting for the result. The provider task may still be running. Generating again creates a new task.',
  'errorHint': 'Generation could not finish. Check the description or try again later.',
  'inspect': 'Inspect',
  'details': 'View full prompt',
  'download': 'Download MP4',
  'playbackError': 'The video cannot be played right now. You can still try downloading the file.',
  'meta': '{duration}s · {resolution} · {orientation}',
  'composer.open': 'Open video generation',
  'composer.close': 'Exit video generation',
  'composer.orientation': 'Aspect ratio',
  'composer.resolution': 'Video resolution',
  'composer.duration': 'Video duration',
  'composer.seconds': '{n}s',
  'composer.settings': 'Video generation settings',
  'composer.placeholder': 'Describe the subject, action, scene, camera movement, and sound…',
  'submit.promptRequired': 'Describe your video first',
  'submit.imagesOnly': 'Video generation accepts image attachments only. Remove other files.',
  'remake.notice': 'Preview only. Check the worn hat against the product image; the held item should remain unchanged. Review lip sync.',
  'submit.unavailable': 'This chat is unavailable. Reopen it and try again.',
  'submit.failed': 'Could not confirm the video request. Check the current task before trying again.',
  'stop': 'Stop waiting',
  'stopFailed': 'Could not stop waiting. Try again shortly.',
  'errorDetails': 'View error details',
  'handoff': 'Generate video from this prompt',
  'editAgain': 'Edit again',
  'editHint': 'Review and send to generate again',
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
