/** Composer video controls and submission validation. */
import { useEffect, useRef, useState } from 'react'
import { IconVideoPromptOutlineRegular, Menu, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest } from '@deepseek-ai/dsh-tool-generate-video/types'
import { ASPECT_RATIOS, RESOLUTIONS, VIDEO_TOOL_ID, audioReferences, type createVideoStore } from './settings.ts'

/** Session operations used by the video input entry. */
export interface VideoChipInjected extends ComposerToolChipInjected {
  setPlaceholder: (text: string | null) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  imageCount: (request: ComposerSubmitRequest) => number
  send: (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'images'>, includeImages: boolean) => Promise<SubmitOutcome>
}

/** Props assembled by the composer slot and its settings store. */
export type VideoChipProps = PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createVideoStore>> & InjectFace<VideoChipInjected> & PropsLocale<'generateVideo'>

/** Select generation parameters while preserving the user's editable prompt. */
export function VideoChip({ useToolFocus, useToolRoster, useStore, actions, setFocus, setPlaceholder,
  registerSubmitInterceptor, imageCount, send, t }: VideoChipProps) {
  const focus = useToolFocus(value => value)
  const roster = useToolRoster(value => value)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const current = useRef({ active, settings })
  current.current = { active, settings }
  const [open, setOpen] = useState<'aspectRatio' | 'resolution' | 'duration' | null>(null)

  useEffect(() => {
    if (!active) return
    setPlaceholder(t('composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, setPlaceholder, t])

  useEffect(() => registerSubmitInterceptor(async (request) => {
    const { active, settings } = current.current
    if (!active) return null
    if (request.text.trim() === '') return { kind: 'error', text: t('submit.promptRequired') }
    const images = imageCount(request)
    if (images !== request.attachmentIds.length) return { kind: 'error', text: t('submit.imagesOnly') }
    if (settings.useImages && images > 9) return { kind: 'error', text: t('submit.imageLimit') }
    const audios = audioReferences(settings.audioUrls)
    if (audios === null) return { kind: 'error', text: t('submit.audioInvalid') }
    const args = {
      prompt: request.text.trim(), aspectRatio: settings.aspectRatio,
      resolution: settings.resolution, duration: settings.duration,
      referenceAudioUrls: audios,
    }
    return send(request, args, settings.useImages)
  }), [registerSubmitInterceptor, imageCount, send, t])

  if (focus !== null && !active) return null
  if (!active) return (
    <ModeChip>
      <ModeChip.Segment kind="identity" label={t('composer.open')} icon={<IconVideoPromptOutlineRegular size={14} />}
        onClick={() => { setFocus(VIDEO_TOOL_ID) }}>{t('title')}</ModeChip.Segment>
    </ModeChip>
  )

  const maxDuration = settings.resolution === '1080p' ? 10 : 15
  const controls = [
    { id: 'aspectRatio' as const, value: settings.aspectRatio, label: t('composer.orientation'),
      display: t(settings.aspectRatio), items: ASPECT_RATIOS.map(id => ({ id, label: t(id) })),
      select: (id: string) => { if (id === 'landscape' || id === 'portrait') actions.setAspectRatio(id) } },
    { id: 'resolution' as const, value: settings.resolution, label: t('composer.resolution'),
      display: settings.resolution, items: RESOLUTIONS.map(id => ({ id, label: id })),
      select: (id: string) => { if (id === '480p' || id === '768p' || id === '1080p') actions.setResolution(id) } },
    { id: 'duration' as const, value: String(settings.duration), label: t('composer.duration'),
      display: t('composer.seconds', { n: settings.duration }),
      items: Array.from({ length: maxDuration }, (_, index) => ({ id: String(index + 1), label: t('composer.seconds', { n: index + 1 }) })),
      select: (id: string) => { actions.setDuration(Number(id)) } },
  ]
  return (
    <ModeChip focused>
      <ModeChip.Back label={t('composer.switch')} items={roster.map(tool => ({ id: tool.id, label: tool.label }))}
        selectedId={VIDEO_TOOL_ID} onSelect={setFocus} />
      <ModeChip.Segment kind="identity" label={t('title')} icon={<IconVideoPromptOutlineRegular size={14} />}>{t('title')}</ModeChip.Segment>
      {controls.map(control => (
        <Menu key={control.id} open={open === control.id} portal side="top" compact
          selectedId={control.value} items={control.items}
          onSelect={(id) => { control.select(id); setOpen(null) }} onClose={() => { setOpen(null) }}
          anchor={<ModeChip.Segment kind="param" label={control.label} expanded={open === control.id}
            onClick={() => { setOpen(open === control.id ? null : control.id) }}>{control.display}</ModeChip.Segment>} />
      ))}
      <ModeChip.Exit label={t('composer.close')} onClick={() => { setOpen(null); setFocus(null) }} />
    </ModeChip>
  )
}
