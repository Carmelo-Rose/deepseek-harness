// video_to_prompt toolview: the generic ToolRow chrome carries the call line,
// and the product blocks the answer splits into are pinned under it as their
// own modules — 音画总结, 分组生成, 口播文案, and 逐镜分析, each rendered only
// when the answer carried it.
//
// The modules sit outside the collapsible body on purpose. They are the output
// the user acts on next, and the migrated Mono workflow
// (`src/popup/workflow-video.js`) presents the summary/breakdown pair this way;
// requiring a disclosure click to reach them would hide the product behind the
// chrome. What keeps a twenty-shot table from burying the conversation is the
// module body's own max-height and scroll, not a collapsed row.
//
// The summary module paints labeled fields (画面风格 / 音频风格 / 人物与场景 /
// 复刻可行性 / 可复用提示词) when those parse; copy still writes the verbatim
// summary block, which the host closes before the appended sections. When the
// modules are present the ToolRow expanded output is omitted so the vendor
// dump does not appear beside them.
//
// The video handoff slot renders in two places because the two carry different
// currency. On the summary module it hands over the whole video's reusable
// prompt plus the reported orientation — never a duration, since no single
// generation covers a whole video and a prefilled number would claim otherwise.
// On each row of the groups module it hands over one generation-sized segment
// with both the orientation and that segment's duration.

import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import {
  Button, IconCheckOutlineRegular, IconCopyOutlineRegular, IconSparkleRegular, useClipboardCopy,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '../../contract/slots.ts'
import { CONVERSATION_NS as NS } from '../../locale.ts'
import { toolRowModel } from '../models/tool-call-model.ts'
import { videoPromptCardModel, type VideoGroupRow as VideoGroupRowModel } from '../models/video-prompt-card-model.ts'
import { ToolRow } from '../components/ToolRow.tsx'
import { VideoShotTable } from '../components/VideoShotTable.tsx'
import { VideoSummaryBody } from '../components/VideoSummaryBody.tsx'
import css from './VideoPromptRow.module.css'

type VideoPromptRowProps = ToolCallViewProps
  & PropsLocale<'conversation'>
  & PropsRenderSlots<'tool.call.videoPrompt.actions'>

function PromptCopyButton({ text, label, t }: {
  text: string
  /** Visible label for this module's copy action, before the copied echo. */
  label: string
  t: VideoPromptRowProps['t']
}) {
  const { copied, onCopy } = useClipboardCopy(text)

  return (
    <Button
      variant="outline"
      size="sm"
      className={css.copyButton}
      icon={copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />}
      onClick={onCopy}
    >
      {copied ? t('copied') : label}
    </Button>
  )
}

/** One pinned output module: a titled header with its actions over a scrolling body. */
function VideoPromptModule({ title, copy, actions, t, children }: {
  title: string
  /** Verbatim text this module's copy button writes, and its label; omit for no copy action. */
  copy?: { text: string; label: string }
  /** Extra actions rendered after the copy button (the video handoff slot). */
  actions?: ReactNode
  t: VideoPromptRowProps['t']
  children: ReactNode
}) {
  return (
    <section className={css.module}>
      <header className={css.moduleHead}>
        <span className={css.moduleTitle}>{title}</span>
        <span className={css.moduleActions}>
          {copy !== undefined && <PromptCopyButton text={copy.text} label={copy.label} t={t} />}
          {actions}
        </span>
      </header>
      <div className={css.moduleBody}>{children}</div>
    </section>
  )
}

/**
 * One generation-sized segment: its shot range and duration, the handoff the
 * video composer fills, and the assembled prompt that handoff carries.
 * @param props - the group row, its 1-based position, the reported orientation, and the slot and locale seats.
 * @returns the segment row.
 */
function VideoGroupRow({ group, index, aspectRatio, renderSlot, t }: {
  group: VideoGroupRowModel
  index: number
  /** Orientation to prefill, or null when the answer reported none. */
  aspectRatio: 'landscape' | 'portrait' | null
  renderSlot: VideoPromptRowProps['renderSlot']
  t: VideoPromptRowProps['t']
}) {
  return (
    <div className={css.group}>
      <div className={css.groupHead}>
        <span className={css.groupTitle}>
          {t('videoPrompt.group.heading', {
            index, from: group.from, to: group.to, seconds: group.seconds,
          })}
        </span>
        <span className={css.moduleActions}>
          {renderSlot('tool.call.videoPrompt.actions', {
            prompt: group.prompt,
            durationSeconds: group.seconds,
            ...(aspectRatio === null ? {} : { aspectRatio }),
          })}
        </span>
      </div>
      <p className={css.prose}>{group.prompt}</p>
    </div>
  )
}

/**
 * Render one `video_to_prompt` call: the generic row with a shot-count summary
 * suffix, then the two pinned output modules — the shot breakdown (as the
 * parsed table when there is one, else its text) and the summary block that
 * carries the reusable generation prompt.
 *
 * A completion whose formatting drifted past the parser leaves both blocks
 * empty; a pinned module then shows the whole answer with a copy action.
 * @param props - Tool call lifecycle data and the conversation locale seat.
 * @returns The video-to-prompt tool row.
 */
export function VideoPromptRow({ toolName, block, inspect, useDisclosure, t, renderSlot }: VideoPromptRowProps) {
  const model = toolRowModel(toolName, block)
  const card = model.state === 'ok' ? videoPromptCardModel(block) : null
  const output = model.state === 'ok' ? model.output : null
  const storyboard = card === null ? '' : card.storyboard
  const summary = card === null ? '' : card.summary
  const hasStoryboard = card !== null && (card.shots.length > 0 || storyboard.length > 0)
  const hasSummary = summary.length > 0
  // When the two product modules are present, hide the ToolRow expanded
  // bilingual dump — the modules already show the Chinese product view.
  const showModules = hasSummary && hasStoryboard
  const fallbackText = showModules ? null : output
  const suffix = card === null || card.shots.length === 0
    ? null
    : card.totalSeconds === null
      ? t('videoPrompt.summary.shots', { count: card.shots.length })
      : t('videoPrompt.summary.shotsWithDuration', {
        count: card.shots.length,
        seconds: card.totalSeconds,
      })
  // Image and Video prompt rows flatten their own model into the same ToolRow props; each feature row stays local to its package.
  /* jscpd:ignore-start */
  return (
    <div className={css.wrap}>
      <ToolRow
        useDisclosure={useDisclosure}
        t={t}
        variant={model.variant}
        toolName={toolName}
        icon={<IconSparkleRegular size={14} />}
        title={t(model.titleKey)}
        summary={model.summary}
        /* jscpd:ignore-end */
        summarySuffix={suffix}
        bodyRaw={model.bodyRaw}
        output={model.state === 'ok' ? null : model.output}
        errorSummary={model.errorSummary}
        state={model.state}
        inspect={inspect}
      />
      {showModules && (
        <div className={css.modules}>
          <VideoPromptModule
            title={t('videoPrompt.module.summary')}
            copy={{ text: summary, label: t('videoPrompt.copy.summary') }}
            actions={renderSlot('tool.call.videoPrompt.actions', {
              prompt: card.reusablePrompt.length > 0 ? card.reusablePrompt : summary,
              ...(card.aspectRatio === null ? {} : { aspectRatio: card.aspectRatio }),
            })}
            t={t}
          >
            <VideoSummaryBody
              display={card.summaryDisplay}
              fallback={summary}
              t={t}
            />
          </VideoPromptModule>
          {card.groups.length > 0 && (
            <VideoPromptModule title={t('videoPrompt.module.groups')} t={t}>
              {card.groups.map((group, index) => (
                <VideoGroupRow
                  key={`${group.from}-${group.to}`}
                  group={group}
                  index={index + 1}
                  aspectRatio={card.aspectRatio}
                  renderSlot={renderSlot}
                  t={t}
                />
              ))}
            </VideoPromptModule>
          )}
          {card.script.length > 0 && (
            <VideoPromptModule
              title={t('videoPrompt.module.script')}
              copy={{ text: card.script, label: t('videoPrompt.copy.script') }}
              t={t}
            >
              <p className={css.prose}>{card.script}</p>
            </VideoPromptModule>
          )}
          <VideoPromptModule
            title={t('videoPrompt.module.storyboard')}
            copy={{
              text: storyboard.length > 0 ? storyboard : (output ?? ''),
              label: t('videoPrompt.copy.storyboard'),
            }}
            t={t}
          >
            {card.shots.length > 0
              ? <VideoShotTable card={card} t={t} />
              : <p className={css.prose}>{storyboard}</p>}
          </VideoPromptModule>
        </div>
      )}
      {fallbackText !== null && fallbackText.length > 0 && (
        <div className={css.modules}>
          <VideoPromptModule title={t('videoPrompt.module.summary')}
            copy={{ text: fallbackText, label: t('copy') }} t={t}
            actions={renderSlot('tool.call.videoPrompt.actions', { prompt: fallbackText })}>
            <p className={css.prose}>{fallbackText}</p>
          </VideoPromptModule>
        </div>
      )}
    </div>
  )
}

/** Register the video-prompt-specific keyed Tool view. */
export const videoPromptToolview = {
  name: 'video-prompt-toolview',
  inject: ['slots'],
  /**
   * Register the two-module row under the model-facing tool name.
   * @param ctx - registrant context; disposal follows the slot registration.
   */
  apply(ctx: Context): void {
    ctx.slots.inject('tool.call.toolview', () =>
      ctx.slots.register({
        name: 'tool.call.toolview',
        key: 'video_to_prompt',
        locale: NS,
        children: {
          'tool.call.videoPrompt.actions': { kind: 'list', scope: 'session' },
        },
      }, VideoPromptRow))
  },
}
