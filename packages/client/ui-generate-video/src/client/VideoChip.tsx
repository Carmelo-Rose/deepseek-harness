/** Composer video controls and submission validation. */
import { useEffect, useRef, useState } from 'react'
import { IconVideoPromptOutlineRegular, IconFollowsystemOutlineRegular, IconPaperclipOutlineRegular, Menu, MenuItemButton, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest } from '@deepseek-ai/dsh-tool-generate-video/types'
import { ASPECT_RATIOS, RESOLUTIONS, VIDEO_TOOL_ID, audioReferences, type createVideoStore } from './settings.ts'
import { VideoDock } from './VideoDock.tsx'
import css from './VideoDock.module.css'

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
  const [open, setOpen] = useState<'aspectRatio' | 'resolution' | 'duration' | 'references' | null>(null)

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
      display: t(settings.aspectRatio), icon: <IconFollowsystemOutlineRegular size={14} className={settings.aspectRatio === 'portrait' ? css.portrait : undefined} />,
      items: ASPECT_RATIOS.map(id => ({ id, label: t(id), icon: <IconFollowsystemOutlineRegular size={14} className={id === 'portrait' ? css.portrait : undefined} /> })),
      select: (id: string) => { if (id === 'landscape' || id === 'portrait') actions.setAspectRatio(id) } },
    { id: 'resolution' as const, value: settings.resolution, label: t('composer.resolution'),
      display: settings.resolution, items: RESOLUTIONS.map(id => ({ id, label: id })),
      select: (id: string) => { if (id === '480p' || id === '768p' || id === '1080p') actions.setResolution(id) } },
  ]
  return (
    <ModeChip focused>
      <ModeChip.Back label={t('composer.switch')} items={roster.map(tool => ({ id: tool.id, label: tool.label }))}
        selectedId={VIDEO_TOOL_ID} onSelect={setFocus} />
      <ModeChip.Segment kind="identity" label={t('title')} icon={<IconVideoPromptOutlineRegular size={14} />}><span className={css.compactLabel}>{t('title')}</span></ModeChip.Segment>
      {controls.map(control => (
        <Menu key={control.id} open={open === control.id} portal side="top" compact
          selectedId={control.value} items={control.items}
          onSelect={(id) => { control.select(id); setOpen(null) }} onClose={() => { setOpen(null) }}
          anchor={<ModeChip.Segment kind="param" label={control.label} expanded={open === control.id}
            icon={'icon' in control ? control.icon : undefined}
            onClick={() => { setOpen(open === control.id ? null : control.id) }}>{control.display}</ModeChip.Segment>} />
      ))}
      <Menu open={open === 'duration'} portal side="top" compact listClassName={css.parameterMenu}
        onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('composer.duration')} expanded={open === 'duration'}
          onClick={() => { setOpen(open === 'duration' ? null : 'duration') }}>{t('composer.seconds', { n: settings.duration })}</ModeChip.Segment>}>
        <div className={css.duration}>
          <div className={css.heading}><span>{t('composer.duration')}</span><span>{t('composer.seconds', { n: settings.duration })}</span></div>
          <input type="range" min={1} max={maxDuration} step={1} value={settings.duration} aria-label={t('composer.duration')}
            aria-valuetext={t('composer.seconds', { n: settings.duration })}
            onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}
            onChange={(event) => { actions.setDuration(Number(event.target.value)) }} />
          <div className={css.rangeLabels}><span>{t('composer.seconds', { n: 1 })}</span><span>{t('composer.seconds', { n: maxDuration })}</span></div>
          <div className={css.presets}>
            {[5, 10, 15].filter(n => n <= maxDuration).map(n => <MenuItemButton key={n}
              onSelect={() => { actions.setDuration(n); setOpen(null) }}>{t('composer.seconds', { n })}</MenuItemButton>)}
          </div>
        </div>
      </Menu>
      <Menu open={open === 'references'} portal side="top" compact listClassName={css.parameterMenu}
        onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('composer.settings')} icon={<IconPaperclipOutlineRegular size={14} />}
          expanded={open === 'references'} onClick={() => { setOpen(open === 'references' ? null : 'references') }}><span className={css.compactLabel}>{t('composer.references')}</span></ModeChip.Segment>}>
        <VideoDock useStore={useStore} actions={actions} t={t} />
      </Menu>
      <ModeChip.Exit label={t('composer.close')} onClick={() => { setOpen(null); setFocus(null) }} />
    </ModeChip>
  )
}
