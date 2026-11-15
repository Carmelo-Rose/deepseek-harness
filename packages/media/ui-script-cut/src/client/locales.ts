/** Localized script-cut intake and review copy. */
export const zh = {
  label: '按文案挑动作', 'label.trim': '口播去停顿', close: '关闭',
  'mode.pick': '按文案挑动作', 'mode.trim': '口播去停顿',
  'chip.draft.trim': '请只剪这条视频的口播停顿，保留原声。',
  upload: '请先选择一条视频', oneVideo: '请只保留一条视频',
  review: '审片', open: '打开审片', 'open.trim': '打开口播去停顿审片', preview: '参考剪辑（交付版）', original: '原素材', version: '版本', current: '当前版本',
  compare: '查看旧版', restore: '恢复这个版本', modify: '修改这句', edit: '补充修改要求（可选）', submit: '填入输入框', cancel: '取消',
  draftHint: '填入后可继续编辑，点击发送才开始剪辑',
  'draft.occupied': '请先处理主输入框中已有的内容，或等待提交完成', 'draft.unavailable': '暂时无法填入输入框，请重新打开任务后重试',
  intent: '修改方式', 'intent.replace': '换个动作', 'intent.match': '更贴合文案', 'intent.extend': '延长片段', 'intent.shorten': '缩短片段',
  useCandidate: '用这个片段', selectedCandidate: '已选择原片 {start}–{end} 秒',
  'request.replace': '为这句换一个动作，从原素材重新选段。', 'request.match': '重新选段，使动作更贴合这句文案；素材不支持时明确说明缺口。',
  'request.extend': '适当延长这句片段，保留完整动作并检查文案时长。', 'request.shorten': '适当缩短这句片段，保留动作核心并检查文案时长。',
  'request.candidate': '使用已展示的候选原片片段：{start}–{end} 秒。',
  play: '播放这句', clip: '原片选段', core: '动作核心', context: '前后多看', alternatives: '其他候选', reason: '选择理由', action: '动作', gap: '素材缺口',
  voice: '配音', captions: '字幕', overlayHint: '配音和字幕只在审片时叠加，交付的参考剪辑里没有', sample: '下载配音字幕样片', verdict: '复核结论',
  'sync.late': '「{word}」画面比配音晚 {delta} 秒', 'sync.early': '「{word}」画面比配音早 {delta} 秒', 'sync.must': '对不上口，需重剪或说明',
  checks: '自检结果', reference: '下载参考剪辑', report: '下载剪辑记录', edl: '下载剪辑表', stop: '停止', retry: '重试', empty: '这里会显示完成的剪辑', failed: '暂时无法读取剪辑结果',
  'trim.variants': '重拍版本', 'trim.variant.default': '去停顿', 'trim.variant.later': '保留后一遍', 'trim.variant.earlier': '保留第一遍',
  'trim.duration': '原片 {source} 秒 → 成片 {output} 秒', 'trim.preview': '原声成片 · {label}', 'trim.download': '下载此版本', 'trim.download.main': '下载',
  details: '详情', progress: '处理中',
  'trim.retakes': '重拍说明', 'trim.retake.auto': '检测到重拍：前一遍 {earlierStart}–{earlierEnd} 秒，后一遍 {laterStart}–{laterEnd} 秒（相似度 {similarity}%），已自动保留其中一遍',
  'trim.retake.manual': '发现疑似重拍：前一遍 {earlierStart}–{earlierEnd} 秒，后一遍 {laterStart}–{laterEnd} 秒（相似度 {similarity}%），未自动删除，请播放确认',
  'trim.noTranscription': '未能获取粗转写，无法自动识别重拍；请播放原声并查看切点图确认', 'trim.noRetakes': '未检测到重拍',
  'trim.checkImage': '切点图', 'trim.checkImageAlt': '展示保留片段和剪除区间的切点图', 'trim.cuts': '剪除区间', 'trim.noCuts': '没有剪除区间',
  'trim.cut.range': '原片 {start}–{end} 秒，时长 {duration} 秒', 'trim.cut.manual': '按要求剪除', 'trim.cut.pause': '长停顿', 'trim.cut.later': '重拍，保留后一遍', 'trim.cut.earlier': '重拍，保留第一遍',
  range: '{start}–{end} 秒', candidate: '{start}–{end} 秒 · {reason}',
  failureDetails: '查看本轮问题',
  'stage.created': '任务已创建', 'stage.indexing': '建档中', 'stage.timing': '计时中', 'stage.selecting': '选段中', 'stage.rendering': '剪接中', 'stage.checking': '自检中', 'stage.reviewing': '画面复核中', 'stage.ready': '可审片', 'stage.failed': '本轮未完成，上一版仍可播放', 'stage.stopped': '已停止，上一版仍可播放', 'stage.interrupted': '上次处理已中断，可重试',
  'request.modify': '修改文案剪辑：taskId={id}，baseVersion={version}，beatId={beat}。要求：{request}。只改这句，重新自检并看图复核后发布新版。',
  'request.restore': '用 script_cut 恢复旧版：taskId={id}，baseVersion={base}，version={version}。',
  'request.stop': '停止文案剪辑任务：用 script_cut stop，taskId={id}。',
  'request.retry': '重试文案剪辑任务 taskId={id}，保留当前已发布版本。读取任务和上次错误，继续选段、render、自检和看图复核，成功后 publish。',
  'request.stop.trim': '停止口播去停顿任务：用 script_cut stop，taskId={id}。',
  'request.retry.trim': '重试口播去停顿任务 taskId={id}，保留已发布版本。读取任务和上次错误，按原参数再次 trim；inspect 查看切点图，写明复核结果后 publish。',
  chooseVideo: '选择视频',
} satisfies Record<string, string>
/** Keys owned by this plugin. */
export type ScriptCutKey = keyof typeof zh
/** English copy, checked against the Chinese key set. */
export const en = {
  label: 'Choose actions from script', 'label.trim': 'Trim spoken pauses', close: 'Close',
  'mode.pick': 'Choose actions to match script', 'mode.trim': 'Trim spoken pauses',
  'chip.draft.trim': 'Please remove only the spoken pauses from this video and keep the original audio.',
  upload: 'Choose one video first', oneVideo: 'Keep only one video',
  review: 'Review cut', open: 'Open review', 'open.trim': 'Open pause trim review', preview: 'Reference cut (deliverable)', original: 'Source', version: 'Version', current: 'Current version',
  compare: 'View earlier version', restore: 'Restore this version', modify: 'Modify sentence', edit: 'Additional changes (optional)', submit: 'Fill composer', cancel: 'Cancel',
  draftHint: 'Edit the filled draft, then send it to start cutting',
  'draft.occupied': 'Resolve the existing composer content or wait for submission to finish', 'draft.unavailable': 'Unable to fill the composer. Reopen the task and try again.',
  intent: 'Change type', 'intent.replace': 'Choose another action', 'intent.match': 'Match the script better', 'intent.extend': 'Extend the clip', 'intent.shorten': 'Shorten the clip',
  useCandidate: 'Use this clip', selectedCandidate: 'Selected source interval: {start}–{end} s',
  'request.replace': 'Choose another action for this sentence from the source.', 'request.match': 'Choose an action that better matches this sentence; describe any missing source material.',
  'request.extend': 'Extend this sentence’s clip while keeping the complete action and checking script timing.', 'request.shorten': 'Shorten this sentence’s clip while retaining the action core and checking script timing.',
  'request.candidate': 'Use the displayed candidate source interval: {start}–{end} s.',
  play: 'Play sentence', clip: 'Source selection', core: 'Action core', context: 'Show context', alternatives: 'Other candidates', reason: 'Selection reason', action: 'Action', gap: 'Missing action',
  voice: 'Voice', captions: 'Captions', overlayHint: 'Voice and captions are review overlays; the delivered reference cut has neither', sample: 'Download captioned preview', verdict: 'Review notes',
  'sync.late': '“{word}”: picture {delta} s behind the voice', 'sync.early': '“{word}”: picture {delta} s ahead of the voice', 'sync.must': 'Out of sync; recut or explain',
  checks: 'Checks', reference: 'Download reference cut', report: 'Download cut record', edl: 'Download EDL', stop: 'Stop', retry: 'Retry', empty: 'Completed cuts will appear here', failed: 'Unable to read the cut',
  'trim.variants': 'Retake versions', 'trim.variant.default': 'Trim pauses', 'trim.variant.later': 'Keep later take', 'trim.variant.earlier': 'Keep first take',
  'trim.duration': 'Source {source} s → cut {output} s', 'trim.preview': 'Cut with original audio · {label}', 'trim.download': 'Download this version', 'trim.download.main': 'Download',
  details: 'Details', progress: 'Working',
  'trim.retakes': 'Retake details', 'trim.retake.auto': 'Retake detected: first take {earlierStart}–{earlierEnd} s, later take {laterStart}–{laterEnd} s ({similarity}% similarity); one take was removed automatically',
  'trim.retake.manual': 'Possible retake: first take {earlierStart}–{earlierEnd} s, later take {laterStart}–{laterEnd} s ({similarity}% similarity); neither was removed automatically, so listen and confirm',
  'trim.noTranscription': 'Rough transcription is unavailable, so retakes could not be identified automatically. Play the original audio and inspect the cut-point image', 'trim.noRetakes': 'No retakes detected',
  'trim.checkImage': 'Cut-point image', 'trim.checkImageAlt': 'Cut-point image showing kept segments and removed intervals', 'trim.cuts': 'Removed intervals', 'trim.noCuts': 'No intervals were removed',
  'trim.cut.range': 'Source {start}–{end} s, duration {duration} s', 'trim.cut.manual': 'Removed at request', 'trim.cut.pause': 'Long pause', 'trim.cut.later': 'Retake; kept the later take', 'trim.cut.earlier': 'Retake; kept the first take',
  range: '{start}–{end} s', candidate: '{start}–{end} s · {reason}',
  failureDetails: 'Show this attempt’s issues',
  'stage.created': 'Created', 'stage.indexing': 'Indexing', 'stage.timing': 'Measuring timing', 'stage.selecting': 'Selecting actions', 'stage.rendering': 'Rendering', 'stage.checking': 'Checking', 'stage.reviewing': 'Reviewing images', 'stage.ready': 'Ready for review', 'stage.failed': 'This attempt failed; the previous video is retained', 'stage.stopped': 'Stopped; the previous video is retained', 'stage.interrupted': 'Previous attempt interrupted; retry available',
  'request.modify': 'Modify script cut: taskId={id}, baseVersion={version}, beatId={beat}. Request: {request}. Change only this sentence, rerun checks and visually review before publishing.',
  'request.restore': 'Restore with script_cut: taskId={id}, baseVersion={base}, version={version}.',
  'request.stop': 'Stop the script cut with script_cut stop: taskId={id}.',
  'request.retry': 'Retry script cut taskId={id}, preserving published versions. Read the task and previous error, continue selection, render, checks and visual review, then publish.',
  'request.stop.trim': 'Stop the spoken-pause trim with script_cut stop: taskId={id}.',
  'request.retry.trim': 'Retry spoken-pause trim taskId={id}, preserving published versions. Read the task and previous error, rerun trim with the recorded parameters, inspect the cut-point image, record the review, then publish.',
  chooseVideo: 'Choose video',
} satisfies Record<ScriptCutKey, string>
declare module '@deepseek-ai/dsh-client-ui-slots' { interface LocaleNamespaceMap { scriptCut: ScriptCutKey } }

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
