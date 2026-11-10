// Labeled summary body for `video_to_prompt`: paints 画面风格 / 音频风格 /
// 人物与场景 / 复刻可行性 / 可复用提示词 when those fields parse, otherwise the
// verbatim prose. Clipboard copy stays on the parent module and still uses the
// full summary block.

import { IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { VideoSummaryDisplay } from '../models/video-prompt-card-model.ts'
import css from './VideoSummaryBody.module.css'

/** Props for the labeled (or prose-fallback) summary body. */
export interface VideoSummaryBodyProps {
  /** Display projection derived from the summary block + reusable prompt. */
  display: VideoSummaryDisplay
  /** Verbatim summary used only when no labeled field parsed. */
  fallback: string
  t: TranslateNS<'conversation'>
}

/**
 * Render the summary module body as labeled fields when possible.
 * @param props - display projection, prose fallback, and locale seat.
 * @returns the summary body.
 */
export function VideoSummaryBody({ display, fallback, t }: VideoSummaryBodyProps) {
  if (!display.hasLabeledFields) {
    return <p className={css.prose}>{fallback}</p>
  }
  return (
    <div className={css.fields}>
      {display.visualStyle.length > 0 && (
        <div className={css.field}>
          <span className={css.label}>{t('videoPrompt.field.visual')}</span>
          <span className={css.value}>{display.visualStyle}</span>
        </div>
      )}
      {display.audioStyle.length > 0 && (
        <div className={css.field}>
          <span className={css.label}>{t('videoPrompt.field.audio')}</span>
          <span className={css.value}>{display.audioStyle}</span>
        </div>
      )}
      {display.anchors.length > 0 && (
        <div className={css.field}>
          <span className={css.label}>{t('videoPrompt.field.anchors')}</span>
          <span className={css.value}>{display.anchors}</span>
        </div>
      )}
      {display.feasibility.length > 0 && (
        <div className={css.field}>
          <span className={css.label}>{t('videoPrompt.field.feasibility')}</span>
          <span className={css.value}>{display.feasibility}</span>
        </div>
      )}
      {display.reusablePrompt.length > 0 && (
        <div className={css.prompt}>
          <span className={css.promptLabel}>
            <span className={css.promptMark} aria-hidden>
              <IconSparkleRegular size={14} />
            </span>
            {t('videoPrompt.field.prompt')}
          </span>
          <p className={css.promptBody}>{display.reusablePrompt}</p>
        </div>
      )}
    </div>
  )
}
