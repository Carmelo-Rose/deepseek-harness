/** Composer video Studio controls. Submit records a local demo and does not call generation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  IconClockOutlineRegular, IconFollowsystemOutlineRegular, IconPlusOutlineMedium,
  IconSparkleRegular, IconVideoGenerateOutlineRegular, Menu, ModeChip,
  StudioControlBar, StudioControlButton, StudioModeSwitcher,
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
import { VideoDock } from './VideoDock.tsx'
import { VideoDuration } from './VideoDuration.tsx'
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

function styleTitleOf(id: VideoStyleId, t: VideoChipProps['t']): string {
  if (id === 'hat-reference-v1') return t('template.hat')
  if (id === 'standard') return t('template.standard')
  return t(`style.${id}.title`)
}

function demoSnapshot(settings: VideoSettings, text: string, t: VideoChipProps['t']): VideoDemoResult {
  const model = PLANNED_MODELS.find(item => item.id === settings.modelPick)
  const audio = settings.audioUrls.trim()
  return {
    styleTitle: styleTitleOf(videoStyleSpecOf(settings.template).id, t),
    material: audio === '' ? t('demo.noMaterial') : audio,
    aspect: `${t(settings.aspectRatio)} ${t(`ratio.${settings.aspectRatio}`)}`,
    resolution: settings.resolution.toUpperCase(),
    duration: t('composer.seconds', { n: settings.duration }),
    model: model === undefined ? t('demo.notPicked') : `${t(model.labelKey)} · ${t('composer.model.planned')}`,
    prompt: text.trim() === '' ? t('demo.noPrompt') : text.trim(),
  }
}

/**
 * Restore the video Studio bar and record a local result when the global composer sends.
 * The creation-type menu lists only video. Image and Agent entries stay out of this menu.
 * Submit does not call generation, remake, or the attachment picker.
 * @param props - composer focus, video settings, and locale seat.
 * @returns the inactive video chip, or the active video controls and demo feedback.
 */
export function VideoChip({
  useToolFocus, useInput, useStore, actions, setFocus, setPlaceholder,
  registerSubmitInterceptor, registerActivation, t,
}: VideoChipProps) {
  const focus = useToolFocus(value => value)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const input = useInput(value => value)
  const current = useRef({ active, settings })
  current.current = { active, settings }
  const [open, setOpen] = useState<'references' | 'model' | 'spec' | 'duration' | null>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  useEffect(() => {
    if (!active) return
    setPlaceholder(t(settings.template === 'hat-reference-v1' ? 'composer.hatPlaceholder' : 'composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, settings.template, setPlaceholder, t])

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
  const ratioTag = t(`ratio.${settings.aspectRatio}`)
  const resolutionTag = settings.resolution.toUpperCase()
  const specItems: MenuEntry[] = [
    { type: 'label', id: 'spec-orientation', text: t('composer.orientation') },
    ...ASPECT_RATIOS.map(id => ({
      id,
      label: `${t(`ratio.${id}`)} ${t(id)}`,
      icon: <IconFollowsystemOutlineRegular size={14} className={id === 'portrait' ? css.portrait : undefined} />,
    })),
    { type: 'separator', id: 'spec-divider' },
    { type: 'label', id: 'spec-resolution', text: t('composer.resolution') },
    ...RESOLUTIONS.map(id => ({
      id,
      label: id.toUpperCase(),
    })),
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
        <StudioModeSwitcher
          headingLabel={t('studio.modeHeader')}
          triggerLabel={t('studio.modeSwitch')}
          activeLabel={t('chip.label')}
          activeIcon="video"
          selectedId={VIDEO_TOOL_ID}
          options={[{ id: VIDEO_TOOL_ID, label: t('studio.mode.video'), icon: 'video' }]}
          onSelect={(id) => {
            setOpen(null)
            if (id === VIDEO_TOOL_ID) setFocus(VIDEO_TOOL_ID)
          }}
        />
        <span className={css.experimental}>{t('composer.beta')}</span>
        <Menu
          open={open === 'references'}
          portal
          side="top"
          compact
          listClassName={css.parameterMenu}
          onClose={() => { setOpen(null) }}
          anchor={(
            <StudioControlButton
              label={t('composer.references')}
              icon={<IconPlusOutlineMedium size={13} />}
              expanded={open === 'references'}
              onClick={() => { setOpen(open === 'references' ? null : 'references') }}
            >
              {t('composer.references')}
              {input.attachmentIds.length > 0 ? ` (${String(input.attachmentIds.length)})` : ''}
            </StudioControlButton>
          )}
        >
          <VideoDock
            useStore={useStore}
            actions={actions}
            t={t}
            pickAttachments={() => { setOpen(null) }}
          />
        </Menu>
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
          selectedIds={[settings.aspectRatio, settings.resolution]}
          items={specItems}
          onSelect={(id) => {
            if (id === 'landscape' || id === 'portrait') actions.setAspectRatio(id)
            else if (id === '480p' || id === '768p' || id === '1080p') actions.setResolution(id)
            setOpen(null)
          }}
          onClose={() => { setOpen(null) }}
          anchor={(
            <StudioControlButton
              label={t('composer.spec')}
              icon={<IconFollowsystemOutlineRegular size={14} className={settings.aspectRatio === 'portrait' ? css.portrait : undefined} />}
              spark
              expanded={open === 'spec'}
              onClick={() => { setOpen(open === 'spec' ? null : 'spec') }}
            >
              {`${ratioTag} · ${resolutionTag}`}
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
              {t('composer.secondsShort', { n: settings.duration })}
            </StudioControlButton>
          )}
        >
          <VideoDuration useStore={useStore} actions={actions} t={t} close={() => { setOpen(null) }} />
        </Menu>
      </StudioControlBar>
    </div>
  )
}
