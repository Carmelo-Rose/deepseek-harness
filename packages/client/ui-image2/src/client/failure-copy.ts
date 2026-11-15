/**
 * Map a persisted Image2 slot error onto the failure-card sentence.
 * The four sentences match `packages/media/image2-mode/src/setup-failure.ts`.
 * Quota, restart, and stop stay verbatim. Anything else, including an English
 * vendor line or an internal code, is the generic sentence.
 */

/** Locale key for one rewritten failure, or `stored` when the text is already final. */
export type Image2FailureReasonKey =
  | 'failure.reason.config'
  | 'failure.reason.model'
  | 'failure.reason.timeout'
  | 'failure.reason.other'
  | 'stored'

const CONFIG = '生图服务还没配置好，请联系管理员'
const MODEL = '当前账号没有可用的生图模型，请联系管理员'
const TIMEOUT = '等待太久没有结果，请重试'
const OTHER = '生图服务出错了，请稍后重试'
const QUOTA = '生成失败：服务商报错，请稍后再试'
const INTERRUPTED = '服务重启，任务中断，请重试'
const STOPPED = '已停止，未再重试'

/**
 * Choose the sentence a failed slot shows.
 * @param error - the slot's persisted error, when it has one.
 * @returns `stored` when `error` is shown as written, otherwise a locale key.
 */
export function image2FailureReasonKey(error: string | undefined): Image2FailureReasonKey {
  if (error === CONFIG) return 'failure.reason.config'
  if (error === MODEL) return 'failure.reason.model'
  if (error === TIMEOUT) return 'failure.reason.timeout'
  if (error === OTHER) return 'failure.reason.other'
  if (error === QUOTA || error === INTERRUPTED || error === STOPPED) return 'stored'
  return 'failure.reason.other'
}
