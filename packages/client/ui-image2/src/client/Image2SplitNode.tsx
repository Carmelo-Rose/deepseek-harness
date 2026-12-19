import { useCallback } from 'react'
import { IconPanelLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Image2JobSlot } from '@deepseek-ai/dsh-image2-mode/types'
import type { UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { BatchPromptHeader } from './BatchPromptHeader.tsx'
import type {} from './image2-split-definition.ts'
import { Image2SlotGallery } from './ImageGallery.tsx'
import type { Image2SplitVerbs } from './Image2SplitFlow.tsx'
import type { GenerateImageFace } from './slots.ts'
import css from './GenerateImageRow.module.css'

/** Injected verbs for one split node. */
export interface Image2SplitInjected extends GenerateImageFace {
  /** Attach one or more panels to the composer as references. */
  useAsReference: (images: readonly ImageAttachmentRef[]) => Promise<void>
  /** Panels split again: a panel that is itself a collage is no different. */
  split: Image2SplitVerbs
  /** Local click log. */
  recordUiAction?: UiActionRecorder
}

/** Full split node props. */
export type Image2SplitNodeProps =
  PropsRuntime<'conversation.chat.node', 'image2-split'>
  & InjectFace<Image2SplitInjected>
  & PropsLocale<'image2'>

/**
 * Conversation Node for one committed panel split: the panels as ordinary
 * gallery tiles, so a panel is downloaded, selected, and sent back into the
 * composer exactly the way a generated image is.
 * @param props - the split node payload, the image resolver, and copy.
 * @returns the split card.
 */
export function Image2SplitNode({
  node, loadImage, useAsReference, split, recordUiAction = () => undefined, t,
}: Image2SplitNodeProps) {
  const { splitId, panels } = node.data
  const slots: readonly Image2JobSlot[] = panels.map((image, index) => ({
    index,
    status: 'succeeded',
    attempt: 1,
    image,
  }))
  const handleUseAsReference = useCallback((images: readonly ImageAttachmentRef[]) => {
    void useAsReference(images)
  }, [useAsReference])
  return (
    <div className={css.card} data-image2-split={splitId} data-state="ok">
      <BatchPromptHeader
        prompt=""
        fallbackTitle={t('split.node.title')}
        status={t('split.node.summary', { count: panels.length })}
        icon={<IconPanelLeftOutlineRegular size={14} />}
        t={t}
      />
      <Image2SlotGallery
        slots={slots}
        aspectRatio=""
        loadImage={loadImage}
        onRetry={undefined}
        onUseAsReference={handleUseAsReference}
        split={split}
        selectionScope={splitId}
        recordUiAction={recordUiAction}
        t={t}
      />
    </div>
  )
}
