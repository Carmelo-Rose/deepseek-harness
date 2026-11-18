/** Composer video controls. Submit records a local demo and does not call generation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  IconClockOutlineRegular, IconFollowsystemOutlineRegular, IconSparkleRegular,
  IconVideoGenerateOutlineRegular, Menu, ModeChip, StudioControlBar, StudioControlButton,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest, VideoModelOption } from '@deepseek-ai/dsh-tool-generate-video/types'
import {
  ASPECT_RATIOS, RESOLUTIONS, VIDEO_TOOL_ID, type VideoDemoResult, type VideoSettings, type createVideoStore,
} from './settings.ts'
import { videoStyleSpecOf, type VideoStyleId } from './video-styles.ts'
import css from './VideoDock.module.css'

/** Session operations used by the video input entry. */
export interface VideoChipInjected extends ComposerToolChipInjected {
  setPlaceholder: (text: string | null) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  imageCount: (request: ComposerSubmitRequest) => number
  send: (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'images'>, includeImages: boolean) => Promise<SubmitOutcome>
  remake: (request: ComposerSubmitRequest, notes: string) => Promise<SubmitOutcome>
  hooks: ComposerToolChipInjected['hooks'] & {
    videoModels: ObservableSnapshot<readonly VideoModelOption[]>
  }
}

/** Props assembled by the composer slot and its settings store. */
export type VideoChipProps = PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createVideoStore>>
  & InjectFace<VideoChipInjected>
  & PropsLocale<'generateVideo'>

const PLANNED_MODELS = [
  { id: 'grsai-h3', labelKey: 'composer.model.grsaiH3' },
  { id: 'wan-3.0', labelKey: 'composer.model.wan30' },
] as const

const DURATION_PRESETS = [5, 10, 15] as const

function styleTitleOf(id: VideoStyleId, t: VideoChipProps['t']): string {
  if (id === 'hat-reference-v1') return t('template.hat')
  if (id === 'standard') return t('template.standard')
  return t(`style.${id}.title`)
}

function materialLine(ids: readonly string[], t: VideoChipProps['t']): string {
  if (ids.length === 0) return t('demo.noMaterial')
  const labels: string[] = []
  if (ids.includes('product')) labels.push(t('material.product'))
  if (ids.includes('reference')) labels.push(t('material.reference'))
  if (ids.includes('source-video')) labels.push(t('material.sourceVideo'))
  return labels.join('、')
}

function demoSnapshot(settings: VideoSettings, text: string, t: VideoChipProps['t']): VideoDemoResult {
  const model = PLANNED_MODELS.find(item => item.id === settings.modelPick)
  const aspect = settings.aspectPick
  const resolution = settings.resolutionPick
  const duration = settings.durationPick
  return {
    styleTitle: styleTitleOf(videoStyleSpecOf(settings.template).id, t),
    material: materialLine(settings.materials, t),
    aspect: aspect === null ? t('demo.notPicked') : `${t(aspect)} ${t(`ratio.${aspect}`)}`,
    resolution: resolution === null ? t('demo.notPicked') : resolution.toUpperCase(),
    duration: duration === null ? t('demo.notPicked') : t('composer.seconds', { n: duration }),
    model: model === undefined ? t('demo.notPicked') : `${t(model.labelKey)} · ${t('composer.model.planned')}`,
    prompt: text.trim() === '' ? t('demo.noPrompt') : text.trim(),
  }
}

/**
 * Select video demo parameters and record a local result when the global composer sends.
 * This entry does not offer image or Agent switching and does not call a generation service.
 * @param props - composer focus, video settings, and locale seat.
 * @returns the inactive video chip, or the active video controls and demo feedback.
 */
export function VideoChip({
  useToolFocus, useToolRoster, useVideoModels, useStore, actions, setFocus, setPlaceholder,
  registerSubmitInterceptor, registerActivation, t,
}: VideoChipProps) {
  const focus = useToolFocus(value => value)
  void useToolRoster(items => items)
  void useVideoModels(items => items)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const current = useRef({ active, settings })
  current.current = { active, settings }
  const [open, setOpen] = useState<'model' | 'spec' | 'duration' | null>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  useEffect(() => {
    if (!active) return
    setPlaceholder(t('composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, setPlaceholder, t])

  useEffect(() => registerSubmitInterceptor(async (request) => {
    if (request.composerFocus !== undefined && request.composerFocus.id !== VIDEO_TOOL_ID) return null
    if (!current.current.active) {
      return request.composerFocus?.id === VIDEO_TOOL_ID
        ? { kind: 'error', text: t('submit.modeChanged') }
        : null
    }
    actions.setDemoResult(demoSnapshot(current.current.settings, request.text, t))
    return { kind: 'error', text: t('preview.cannotGenerate') }
  }), [registerSubmitInterceptor, actions, t])

  if (focus !== null && !active) return null
  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('composer.open')}
          icon={<IconVideoGenerateOutlineRegular size={14} />}
          tag={t('composer.beta')}
          onClick={activate}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  const model = PLANNED_MODELS.find(item => item.id === settings.modelPick)
  const aspectLabel = settings.aspectPick === null
    ? null
    : `${t(settings.aspectPick)} ${t(`ratio.${settings.aspectPick}`)}`
  const resolutionLabel = settings.resolutionPick === null ? null : settings.resolutionPick.toUpperCase()
  const specParts = [aspectLabel, resolutionLabel].filter((part): part is string => part !== null)
  const specItems: MenuEntry[] = [
    { type: 'label', id: 'spec-orientation', text: t('composer.orientation') },
    ...ASPECT_RATIOS.map(id => ({
      id,
      label: `${t(id)} ${t(`ratio.${id}`)}`,
      icon: <IconFollowsystemOutlineRegular size={14} className={id === 'portrait' ? css.portrait : undefined} />,
    })),
    { type: 'separator', id: 'spec-divider' },
    { type: 'label', id: 'spec-resolution', text: t('composer.resolution') },
    ...RESOLUTIONS.map(id => ({ id, label: id.toUpperCase() })),
  ]
  const demo = settings.demoResult

  return (
    <div className={css.videoEntry}>
      {demo !== null && (
        <section className={css.demoPanel} aria-live="polite" data-video-demo-result>
          <p className={css.demoKicker}>{t('demo.kicker')}</p>
          <p className={css.demoNotice}>{t('demo.notReal')}</p>
          <dl className={css.demoList}>
            <div><dt>{t('demo.style')}</dt><dd>{demo.styleTitle}</dd></div>
            <div><dt>{t('demo.material')}</dt><dd>{demo.material}</dd></div>
            <div><dt>{t('demo.aspect')}</dt><dd>{demo.aspect}</dd></div>
            <div><dt>{t('demo.resolution')}</dt><dd>{demo.resolution}</dd></div>
            <div><dt>{t('demo.duration')}</dt><dd>{demo.duration}</dd></div>
            <div><dt>{t('demo.model')}</dt><dd>{demo.model}</dd></div>
            <div><dt>{t('demo.prompt')}</dt><dd>{demo.prompt}</dd></div>
          </dl>
        </section>
      )}
      <StudioControlBar className={css.videoChip}>
        <span className={css.identity}>
          <IconVideoGenerateOutlineRegular size={15} />
          <span>{t('chip.label')}</span>
          <span className={css.experimental}>{t('composer.beta')}</span>
        </span>
        <StudioControlButton label={t('composer.close')} onClick={() => { setFocus(null) }}>
          {t('composer.close')}
        </StudioControlButton>
        <Menu
          open={open === 'model'}
          portal
          side="top"
          compact
          selectedId={settings.modelPick ?? undefined}
          items={PLANNED_MODELS.map(item => ({
            id: item.id,
            label: `${t(item.labelKey)} · ${t('composer.model.planned')}`,
          }))}
          onSelect={(id) => {
            actions.setModelPick(id)
            setOpen(null)
          }}
          onClose={() => { setOpen(null) }}
          anchor={(
            <StudioControlButton
              label={t('composer.model')}
              icon={<IconSparkleRegular size={14} />}
              accentIcon
              spark
              expanded={open === 'model'}
              onClick={() => { setOpen(open === 'model' ? null : 'model') }}
            >
              {model === undefined ? t('composer.model') : t(model.labelKey)}
            </StudioControlButton>
          )}
        />
        <Menu
          open={open === 'spec'}
          portal
          side="top"
          compact
          selectedIds={[
            ...(settings.aspectPick === null ? [] : [settings.aspectPick]),
            ...(settings.resolutionPick === null ? [] : [settings.resolutionPick]),
          ]}
          items={specItems}
          onSelect={(id) => {
            if (id === 'landscape' || id === 'portrait') actions.setAspectPick(id)
            else if (id === '480p' || id === '768p' || id === '1080p') actions.setResolutionPick(id)
            setOpen(null)
          }}
          onClose={() => { setOpen(null) }}
          anchor={(
            <StudioControlButton
              label={t('composer.spec')}
              icon={<IconFollowsystemOutlineRegular size={14} className={settings.aspectPick === 'portrait' ? css.portrait : undefined} />}
              spark
              expanded={open === 'spec'}
              onClick={() => { setOpen(open === 'spec' ? null : 'spec') }}
            >
              {specParts.length === 0 ? t('composer.spec') : specParts.join(' · ')}
            </StudioControlButton>
          )}
        />
        <Menu
          open={open === 'duration'}
          portal
          side="top"
          compact
          listClassName={css.parameterMenu}
          onClose={() => { setOpen(null) }}
          anchor={(
            <StudioControlButton
              label={t('composer.duration')}
              icon={<IconClockOutlineRegular size={14} />}
              expanded={open === 'duration'}
              onClick={() => { setOpen(open === 'duration' ? null : 'duration') }}
            >
              {settings.durationPick === null
                ? t('composer.duration')
                : t('composer.secondsShort', { n: settings.durationPick })}
            </StudioControlButton>
          )}
        >
          <section className={css.duration}>
            <div className={css.sectionHeading}>{t('composer.duration')}</div>
            <div className={css.durationChoices}>
              {DURATION_PRESETS.map(seconds => (
                <button
                  key={seconds}
                  type="button"
                  className={css.durationChoice}
                  aria-checked={settings.durationPick === seconds}
                  onClick={() => {
                    actions.setDurationPick(seconds)
                    setOpen(null)
                  }}
                >
                  <span className={css.durationValue}>{t('composer.seconds', { n: seconds })}</span>
                  <span className={css.hint}>{t(`duration.${seconds}`)}</span>
                </button>
              ))}
            </div>
          </section>
        </Menu>
      </StudioControlBar>
    </div>
  )
}
