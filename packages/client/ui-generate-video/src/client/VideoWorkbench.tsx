/** Video Studio workbench: style card plus material slots shaped by the selected model's capabilities. */
import { useMemo, useState, type ReactNode } from 'react'
import {
  Checkbox, StudioSlotCard, StudioStyleCard, StylePickerModal,
  type StylePickerCategory, type StylePickerItem,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { VideoInputMode } from '@deepseek-ai/dsh-tool-generate-video/types'
import { audioReferences, isHatStyle, selectedVideoModel, VIDEO_GENERATION_ENABLED, type createVideoStore } from './settings.ts'
import { VIDEO_STYLE_SPECS, videoStyleSpecOf, type VideoStyleId } from './video-styles.ts'
import dock from './VideoDock.module.css'
import css from './VideoWorkbench.module.css'

/** Props assembled for the Video Studio workbench slot. */
export type VideoWorkbenchProps = PropsRuntime<'conversation.input.workbench'>
  & PropsStore<ReturnType<typeof createVideoStore>> & PropsLocale<'generateVideo'>

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'
const VIDEO_ACCEPT = 'video/mp4'

function styleTitleOf(id: VideoStyleId, t: VideoWorkbenchProps['t']): string {
  if (id === 'hat-reference-v1') return t('template.hat')
  if (id === 'standard') return t('template.standard')
  return t(`style.${id}.title`)
}

function stylePromptOf(id: VideoStyleId, t: VideoWorkbenchProps['t']): string | undefined {
  if (id === 'hat-reference-v1' || id === 'standard') return undefined
  if (id === 'product' || id === 'lifestyle' || id === 'cinematic') return t(`template.${id}.prompt`)
  return t(`style.${id}.prompt`)
}

/**
 * Render the style card and the material slots the selected model accepts.
 * Slots add files through the shared composer intake, so they appear as ordinary draft attachments.
 * @param props - workbench owner state, video settings store, and locale seat.
 * @returns the video workbench controls.
 */
export function VideoWorkbench({ locked, attachments, onAddFiles, onRemoveAttachment, useStore, actions,
  useInput, inputActions, useResource, t }: VideoWorkbenchProps): ReactNode {
  const settings = useStore(state => state)
  const draft = useInput(state => state.draft)
  const catalog = useResource<'video-models'>('dsh-resource://video-models/catalog')
  const model = selectedVideoModel(catalog.value, settings)
  const [styleOpen, setStyleOpen] = useState(false)
  const activeSpec = videoStyleSpecOf(settings.template)
  const hat = isHatStyle(settings)
  const images = attachments.filter((item): item is Extract<ComposerAttachment, { kind: 'image' }> => item.kind === 'image')
  const files = attachments.filter(item => item.kind === 'file')

  const categories = useMemo((): readonly StylePickerCategory[] => [
    { id: 'all', label: t('style.category.all') },
    { id: 'talking', label: t('style.category.talking') },
    { id: 'showcase', label: t('style.category.showcase') },
    { id: 'creative', label: t('style.category.creative') },
  ], [t])
  const modalItems = useMemo((): readonly StylePickerItem[] => VIDEO_STYLE_SPECS.map(spec => ({
    id: spec.id, title: styleTitleOf(spec.id, t), category: spec.category, thumbnailSrc: spec.thumbnail,
  })), [t])

  const applyStyle = (id: string): void => {
    const spec = videoStyleSpecOf(id)
    const previous = stylePromptOf(settings.template, t)
    const next = stylePromptOf(spec.id, t)
    actions.setTemplate(spec.id)
    const trimmed = draft.trim()
    if (trimmed === '' || (previous !== undefined && trimmed === previous.trim())) inputActions.setDraft(next ?? '')
    setStyleOpen(false)
  }
  const add = (picked: readonly File[]): void => { if (picked.length > 0) onAddFiles(picked) }
  const remove = (item: ComposerAttachment | undefined): (() => void) | undefined =>
    item === undefined ? undefined : () => { onRemoveAttachment(item.id) }
  const imageSlot = (item: Extract<ComposerAttachment, { kind: 'image' }> | undefined, label: string, key: string, kind: 'product' | 'reference' | 'add' = 'reference') =>
    <StudioSlotCard key={key} label={label} removeLabel={t('studio.slot.remove')} kind={kind} accept={IMAGE_ACCEPT} disabled={locked}
      previewUrl={item?.previewUrl} fileName={item?.file.name} onSelectFiles={add} onRemove={remove(item)} />
  const videoSlot = <StudioSlotCard label={t('studio.slot.video')} removeLabel={t('studio.slot.remove')} kind="video" accept={VIDEO_ACCEPT}
    disabled={locked} fileName={files[0]?.file.name} onSelectFiles={add} onRemove={remove(files[0])} />

  let materials: ReactNode = null
  if (hat) {
    materials = <div className={css.slots}>{imageSlot(images[0], t('studio.slot.product'), 'product', 'product')}{videoSlot}</div>
  } else if (model !== undefined) {
    const supported = model.inputModes.includes(settings.inputMode)
    const canChangeMode = attachments.length === 0 && settings.audioUrls.trim() === ''
    const mode = settings.inputMode
    const imageLimit = mode === 'frames' ? 2 : model.maxImages
    const invalidAudio = audioReferences(settings.audioUrls, model.maxAudios) === null
    materials = <div className={css.materials}>
      {model.inputModes.length > 1 && <div className={css.modes} role="radiogroup" aria-label={t('materials.mode')}>
        {model.inputModes.map((value: VideoInputMode) => <button type="button" role="radio" key={value} className={css.mode}
          aria-checked={value === mode} disabled={locked || (!canChangeMode && value !== mode)}
          onClick={() => { actions.setInputMode(value) }}>{t(`materials.${value}`)}</button>)}
      </div>}
      {!canChangeMode && model.inputModes.length > 1 && <p className={dock.hint}>{t('materials.changeHint')}</p>}
      {!supported && <p className={dock.error} role="alert">{t('materials.unsupported')}</p>}
      <div className={css.slots}>
        {mode === 'frames' ? <>
          {imageSlot(images[0], t('studio.slot.first'), 'first')}
          {imageSlot(images[1], t('studio.slot.last'), 'last')}
        </> : <>
          {mode === 'video-reference' && videoSlot}
          {images.map((item, index) => imageSlot(item, t('materials.imageNumber', { n: index + 1 }), item.id))}
          {images.length < imageLimit && imageSlot(undefined, t('studio.slot.add'), 'add', 'add')}
          <span className={dock.hint}>{t('studio.slot.count', { n: images.length, max: imageLimit })}</span>
        </>}
      </div>
      {mode === 'video-reference' && <div className={css.options}>
        <label className={dock.field}><span>{t('materials.start')}</span>
          <input type="number" min={0} step="any" value={settings.startSeconds} disabled={locked}
            onChange={(event) => { actions.setStartSeconds(Number(event.target.value)) }} /></label>
        <Checkbox checked={settings.requireAudio} onChange={actions.setRequireAudio} label={t('materials.sound')} />
      </div>}
      {mode === 'references' && model.maxAudios > 0 && <details className={dock.audio}>
        <summary>{t('composer.audio')}</summary>
        <label><span>{t('materials.audioLimit', { n: model.maxAudios })}</span>
          <textarea rows={2} value={settings.audioUrls} aria-label={t('composer.audio')} aria-invalid={invalidAudio} disabled={locked}
            placeholder={t('composer.audioPlaceholder')} onChange={(event) => { actions.setAudioUrls(event.target.value) }} />
        </label>
        {model.maxAudioSeconds !== undefined && <p className={dock.hint}>{t('materials.audioSeconds', { n: model.maxAudioSeconds })}</p>}
        {invalidAudio && <p className={dock.error} role="alert">{t('materials.audioInvalid', { n: model.maxAudios })}</p>}
      </details>}
    </div>
  }

  return <div className={css.workbench} data-video-workbench>
    <StudioStyleCard title={styleTitleOf(activeSpec.id, t)} changeLabel={t('style.change')} thumbnailSrc={activeSpec.thumbnail}
      disabled={locked} onClick={() => { setStyleOpen(true) }} />
    {materials}
    <StylePickerModal open={styleOpen} title={t('style.modal.title')} closeLabel={t('style.modal.close')} categoriesLabel={t('style.modal.categories')}
      notice={VIDEO_GENERATION_ENABLED ? undefined : t('preview.cannotGenerate')} contained categories={categories} items={modalItems}
      selectedId={settings.template} onSelect={applyStyle} onClose={() => { setStyleOpen(false) }} />
  </div>
}
