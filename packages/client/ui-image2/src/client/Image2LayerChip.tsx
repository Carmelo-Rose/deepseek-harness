/** Homepage shortcut that uploads one image and starts a layer split. */
import { useCallback, useEffect, useRef } from 'react'
import { IconLayersOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { Image2LayerSplit } from '@deepseek-ai/dsh-image2-mode/types'
import { encodeLayerImage } from './Image2Layers.tsx'

/** Verbs for the homepage layer-split shortcut. */
export interface Image2LayerChipInjected {
  hooks: {
    /** The entry id holding composer tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
  }
  /**
   * Publish one attempt on the main page until it settles.
   * @param task - upload encoding plus the Host split.
   */
  startLayerSplit: (task: () => Promise<void>) => void
  /**
   * Send one encoded upload to the Host.
   * @param image - the file the reader picked.
   * @returns the committed stack.
   */
  commitLayers: (image: EncodedImageAttachment) => Promise<Image2LayerSplit>
}

/** Homepage layer-split chip props. */
export type Image2LayerChipProps =
  PropsRuntime<'conversation.input.left'>
  & InjectFace<Image2LayerChipInjected>
  & PropsLocale<'image2'>

/**
 * Open a file picker from the composer shortcut row and split the chosen image.
 * Another focused tool hides this chip; the attempt itself does not take the row.
 * @param props - focus, the file gesture, and the Host split.
 * @returns the idle shortcut, or nothing while another tool owns the row.
 */
export function Image2LayerChip({
  useToolFocus, registerActivation, startLayerSplit, commitLayers, t,
}: Image2LayerChipProps) {
  const focusedId = useToolFocus(id => id)
  const input = useRef<HTMLInputElement>(null)
  const open = useCallback(() => { input.current?.click() }, [])
  useEffect(() => registerActivation(open), [open, registerActivation])
  if (focusedId !== null) return null
  return (
    <>
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('layers.upload')}
          icon={<IconLayersOutlineRegular size={14} />}
          onClick={open}
        >
          {t('layers.action')}
        </ModeChip.Segment>
      </ModeChip>
      <input
        type="file"
        hidden
        ref={input}
        accept="image/png,image/jpeg,image/webp"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file === undefined) return
          startLayerSplit(async () => {
            const upload = await encodeLayerImage(file).catch((_error: unknown) => {
              throw new Error(t('layers.invalidUpload'))
            })
            await commitLayers(upload)
          })
        }}
      />
    </>
  )
}
