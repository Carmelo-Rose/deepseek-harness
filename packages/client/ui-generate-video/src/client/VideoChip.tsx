/** Composer video controls and submission validation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconVideoGenerateOutlineRegular, IconFollowsystemOutlineRegular, IconPaperclipOutlineRegular, Menu, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerSubmitInterceptor, ComposerSubmitRequest, ComposerToolChipInjected, SubmitOutcome } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DirectVideoRequest } from '@deepseek-ai/dsh-tool-generate-video/types'
import { ASPECT_RATIOS, RESOLUTIONS, VIDEO_TOOL_ID, VIDEO_TEMPLATE_IDS, audioReferences, type createVideoStore } from './settings.ts'
import type { VideoTemplateId } from './settings.ts'
import { VideoDock } from './VideoDock.tsx'
import { VideoDuration } from './VideoDuration.tsx'
import { VideoTemplates } from './VideoTemplates.tsx'
import css from './VideoDock.module.css'

/** Session operations used by the video input entry. */
export interface VideoChipInjected extends ComposerToolChipInjected {
  setPlaceholder: (text: string | null) => void
  registerSubmitInterceptor: (interceptor: ComposerSubmitInterceptor) => () => void
  imageCount: (request: ComposerSubmitRequest) => number
  send: (request: ComposerSubmitRequest, args: Omit<DirectVideoRequest, 'sessionId' | 'images'>, includeImages: boolean) => Promise<SubmitOutcome>
  remake: (request: ComposerSubmitRequest, notes: string) => Promise<SubmitOutcome>
}

/** Props assembled by the composer slot and its settings store. */
export type VideoChipProps = PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createVideoStore>> & InjectFace<VideoChipInjected> & PropsLocale<'generateVideo'>

/** Select generation parameters while preserving the user's editable prompt. */
export function VideoChip({ useToolFocus, useStore, actions, setFocus, setPlaceholder,
  registerSubmitInterceptor, registerActivation, imageCount, send, remake, t, useInput, inputActions, pickAttachments }: VideoChipProps) {
  const focus = useToolFocus(value => value)
  const active = focus === VIDEO_TOOL_ID
  const settings = useStore(value => value)
  const input = useInput(value => value)
  const current = useRef({ active, settings })
  current.current = { active, settings }
  const [open, setOpen] = useState<'template' | 'templates' | 'aspectRatio' | 'resolution' | 'duration' | 'references' | null>(null)
  const activate = useCallback(() => { setFocus(VIDEO_TOOL_ID) }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])

  useEffect(() => {
    if (!active) return
    setPlaceholder(t(settings.template === 'hat-reference-v1' ? 'composer.hatPlaceholder' : 'composer.placeholder'))
    return () => { setPlaceholder(null) }
  }, [active, settings.template, setPlaceholder, t])

  useEffect(() => registerSubmitInterceptor(async (request) => {
    const { active, settings } = current.current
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
    const args = {
      prompt: request.text.trim(), aspectRatio: settings.aspectRatio,
      resolution: settings.resolution, duration: settings.duration,
      referenceAudioUrls: audios,
    }
    return send(request, args, settings.useImages)
  }), [registerSubmitInterceptor, imageCount, send, remake, t])

  if (focus !== null && !active) return null
  if (!active) return (
    <ModeChip>
      <ModeChip.Segment kind="identity" label={t('composer.open')} icon={<IconVideoGenerateOutlineRegular size={14} />}
        tag={t('composer.beta')} onClick={activate}>{t('chip.label')}</ModeChip.Segment>
    </ModeChip>
  )

  const hatRemake = settings.template === 'hat-reference-v1'
  const templateItems = VIDEO_TEMPLATE_IDS.map(id => ({
    id: id as string,
    label: t(id === 'hat-reference-v1' ? 'template.hat' : id === 'standard' ? 'template.standard' : `template.${id}`),
  }))
  const selectTemplate = (id: string): void => {
    if (VIDEO_TEMPLATE_IDS.includes(id as VideoTemplateId)) actions.setTemplate(id as VideoTemplateId)
    setOpen(null)
  }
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
    <ModeChip focused className={css.videoChip ?? ''}>
      <ModeChip.Segment kind="identity" label={t('title')} icon={<IconVideoGenerateOutlineRegular size={14} />}><span className={css.compactLabel}>{t('chip.label')}</span></ModeChip.Segment>
      <Menu open={open === 'template'} portal side="top" compact selectedId={settings.template} items={templateItems}
        onSelect={selectTemplate} onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('composer.template')} expanded={open === 'template'}
          onClick={() => { setOpen(open === 'template' ? null : 'template') }}>
          <span className={css.compactLabel}>{t(hatRemake ? 'template.hatShort' : 'template.standardShort')}</span>
        </ModeChip.Segment>} />
      <Menu open={open === 'templates'} portal side="top" compact listClassName={css.templateMenu}
        onClose={() => { setOpen(null) }} anchor={<ModeChip.Segment kind="param" label={t('composer.templates')}
          expanded={open === 'templates'} onClick={() => { setOpen(open === 'templates' ? null : 'templates') }}>
          <span className={css.templateLabel}>{t('template.illustration')}</span></ModeChip.Segment>}>
        <VideoTemplates useStore={useStore} actions={actions} t={t} hasDraft={input.draft.trim() !== ''}
          setDraft={(text) => { inputActions.setDraft(text) }} close={() => { setOpen(null) }} />
      </Menu>
      {hatRemake ? (
        <>
          <ModeChip.Segment kind="param" label={t('composer.orientation')}>{t('composer.auto')}</ModeChip.Segment>
          <ModeChip.Segment kind="param" label={t('composer.resolution')}>{settings.resolution}</ModeChip.Segment>
          <ModeChip.Segment kind="param" label={t('composer.duration')}>{t('composer.seconds', { n: 10 })}</ModeChip.Segment>
        </>
      ) : controls.map(control => (
        <Menu key={control.id} open={open === control.id} portal side="top" compact
          selectedId={control.value} items={control.items}
          onSelect={(id) => { control.select(id); setOpen(null) }} onClose={() => { setOpen(null) }}
          anchor={<ModeChip.Segment kind="param" label={control.label} expanded={open === control.id}
            icon={'icon' in control ? control.icon : undefined}
            onClick={() => { setOpen(open === control.id ? null : control.id) }}>{control.display}</ModeChip.Segment>} />
      ))}
      {!hatRemake && <Menu open={open === 'duration'} portal side="top" compact listClassName={css.parameterMenu}
        onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('composer.duration')} expanded={open === 'duration'}
          onClick={() => { setOpen(open === 'duration' ? null : 'duration') }}>{t('composer.seconds', { n: settings.duration })}</ModeChip.Segment>}>
        <VideoDuration useStore={useStore} actions={actions} t={t} close={() => { setOpen(null) }} />
      </Menu>}
      <Menu open={open === 'references'} portal side="top" compact listClassName={css.parameterMenu}
        onClose={() => { setOpen(null) }}
        anchor={<ModeChip.Segment kind="param" label={t('composer.references')} icon={<IconPaperclipOutlineRegular size={14} />}
          expanded={open === 'references'} onClick={() => { setOpen(open === 'references' ? null : 'references') }}>
          <span className={css.compactLabel}>{t('composer.references')}</span>
          {input.attachmentIds.length > 0 && <span>{input.attachmentIds.length}</span>}</ModeChip.Segment>}>
        <VideoDock useStore={useStore} actions={actions} t={t} pickAttachments={() => {
          setOpen(null)
          pickAttachments(() => { actions.setUseImages(true) })
        }} />
      </Menu>
      <ModeChip.Exit label={t('composer.close')} onClick={() => { setOpen(null); setFocus(null) }} />
    </ModeChip>
  )
}
