/** Composer video Studio controls and submission validation. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import {
  IconClockOutlineRegular, IconFollowsystemOutlineRegular, IconPlusOutlineMedium,
  IconSparkleRegular, IconVideoGenerateOutlineRegular, Menu, ModeChip,
  StudioControlBar, StudioControlButton, StudioModeSwitcher,
  type MenuEntry, type StudioModeOption,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest, VideoModelOption } from '@deepseek-ai/dsh-tool-generate-video/types'
import {
  ASPECT_RATIOS, DEFAULT_VIDEO_MODEL, RESOLUTIONS, VIDEO_TOOL_ID, audioReferences, resolveComposerDuration,
  type createVideoStore,
} from './settings.ts'
import { VideoDock } from './VideoDock.tsx'
import { VideoDuration } from './VideoDuration.tsx'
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

/** Select generation parameters while preserving the user's editable prompt. */
export function VideoChip({
  useToolFocus, useToolRoster, useVideoModels, useStore, actions, setFocus, setPlaceholder,
  registerSubmitInterceptor, registerActivation, imageCount, send, remake, t, useInput, pickAttachments,
}: VideoChipProps) {
  const focus = useToolFocus(value => value)
  const roster = useToolRoster(items => items)
  const models = useVideoModels(items => items)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const input = useInput(value => value)
  const fallbackModels = useMemo<readonly VideoModelOption[]>(
    () => [{ id: DEFAULT_VIDEO_MODEL, label: t('composer.defaultModel') }],
    [t],
  )
  const availableModels = models.length > 0 ? models : fallbackModels
  const selectedModel = availableModels.find(option => option.id === settings.model) ?? availableModels[0]!
  const current = useRef({ active, settings, modelId: selectedModel.id })
  current.current = { active, settings, modelId: selectedModel.id }
  const durationText = useRef<string | null>(null)
  const onDurationText = useCallback((text: string) => { durationText.current = text }, [])
  const [open, setOpen] = useState<'references' | 'model' | 'spec' | 'duration' | null>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  useEffect(() => {
    if (!active) return
    setPlaceholder(t(settings.template === 'hat-reference-v1' ? 'composer.hatPlaceholder' : 'composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, settings.template, setPlaceholder, t])

  useEffect(() => registerSubmitInterceptor(async (request) => {
    const { active, settings, modelId } = current.current
    if (request.composerFocus !== undefined && request.composerFocus.id !== VIDEO_TOOL_ID) return null
    if (!active) {
      return request.composerFocus?.id === VIDEO_TOOL_ID
        ? { kind: 'error', text: t('submit.modeChanged') } : null
    }
    if (settings.template === 'hat-reference-v1') return remake(request, request.text.trim())
    if (request.text.trim() === '') return { kind: 'error', text: t('submit.promptRequired') }
    const images = imageCount(request)
    if (images !== request.attachmentIds.length) return { kind: 'error', text: t('submit.imagesOnly') }
    if (settings.useImages && images > 9) return { kind: 'error', text: t('submit.imageLimit') }
    const audios = audioReferences(settings.audioUrls)
    if (audios === null) return { kind: 'error', text: t('submit.audioInvalid') }
    const durationMax = settings.resolution === '1080p' ? 10 : 15
    const duration = resolveComposerDuration(durationText.current ?? String(settings.duration), settings.resolution)
    if (!duration.ok) {
      return {
        kind: 'error',
        text: t(duration.reason === 'hd' ? 'duration.hdLimit' : 'duration.invalid', { max: durationMax }),
      }
    }
    if (duration.duration !== settings.duration) actions.setDuration(duration.duration)
    const args = {
      prompt: request.text.trim(),
      model: modelId,
      aspectRatio: settings.aspectRatio,
      resolution: settings.resolution,
      duration: duration.duration,
      referenceAudioUrls: audios,
    }
    return send(request, args, settings.useImages)
  }), [actions, registerSubmitInterceptor, imageCount, send, remake, t])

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

  const hatRemake = settings.template === 'hat-reference-v1'
  const hasImageMode = roster.some(tool => tool.id === 'image2')
  const modeOptions: readonly StudioModeOption[] = [
    { id: VIDEO_TOOL_ID, label: t('studio.mode.video'), icon: 'video' },
    ...(hasImageMode ? [{ id: 'image2', label: t('studio.mode.image'), icon: 'image' as const }] : []),
    { id: 'agent', label: t('studio.mode.agent'), icon: 'agent' },
  ]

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

  return (
    <StudioControlBar className={css.videoChip}>
      <StudioModeSwitcher
        headingLabel={t('studio.modeHeader')}
        triggerLabel={t('studio.modeSwitch')}
        activeLabel={t('chip.label')}
        activeIcon="video"
        selectedId={VIDEO_TOOL_ID}
        options={modeOptions}
        onSelect={(id) => {
          setOpen(null)
          setFocus(id === 'agent' ? null : id)
        }}
      />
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
          pickAttachments={() => {
            setOpen(null)
            pickAttachments(() => { actions.setUseImages(true) })
          }}
        />
      </Menu>
      <Menu
        open={open === 'model'}
        portal
        side="top"
        compact
        selectedId={selectedModel.id}
        items={availableModels.map(option => ({
          id: option.id,
          label: option.label,
        }))}
        onSelect={(id) => {
          actions.setModel(id)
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
            {selectedModel.label}
          </StudioControlButton>
        )}
      />
      {hatRemake ? (
        <>
          <StudioControlButton label={t('composer.spec')}>
            {t('composer.hatSpec')}
          </StudioControlButton>
          <StudioControlButton label={t('composer.duration')} icon={<IconClockOutlineRegular size={14} />}>
            {t('composer.secondsShort', { n: 10 })}
          </StudioControlButton>
        </>
      ) : (
        <>
          <Menu
            open={open === 'spec'}
            portal
            side="top"
            compact
            selectedIds={[settings.aspectRatio, settings.resolution]}
            items={specItems}
            onSelect={(id) => {
              if (id === 'landscape' || id === 'portrait') actions.setAspectRatio(id)
              else actions.setResolution(id as '480p' | '768p' | '1080p')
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
            <VideoDuration useStore={useStore} actions={actions} t={t} onText={onDurationText} close={() => { setOpen(null) }} />
          </Menu>
        </>
      )}
    </StudioControlBar>
  )
}
