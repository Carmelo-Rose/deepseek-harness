import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular,
  IconImageOutlineRegular,
  IconPlusOutlineRegular,
  IconVideoGenerateOutlineRegular,
} from './icons/index.tsx'
import css from './StudioSlotCard.module.css'

/** Semantic asset role that selects a default slot glyph when `icon` is omitted. */
export type StudioSlotKind = 'product' | 'character' | 'scene' | 'design' | 'photo' | 'video' | 'reference' | 'add'

function defaultSlotGlyph(kind: StudioSlotKind): ReactNode {
  switch (kind) {
    case 'product':
      return (
        <svg viewBox="0 0 18 18" width="18" height="18" fill="none" aria-hidden="true">
          <path
            d="M2.5 3.5H4.2L5.6 10.6C5.72 11.18 6.22 11.6 6.82 11.6H13.1C13.68 11.6 14.18 11.2 14.32 10.64L15.4 6H5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="7" cy="14.2" r="1.15" fill="currentColor" />
          <circle cx="12.8" cy="14.2" r="1.15" fill="currentColor" />
        </svg>
      )
    case 'character':
      return (
        <svg viewBox="0 0 18 18" width="18" height="18" fill="none" aria-hidden="true">
          <circle cx="8.2" cy="5.2" r="2.3" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M3.6 14.6C4.1 11.9 5.95 10.3 8.2 10.3C10.45 10.3 12.3 11.9 12.8 14.6"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path
            d="M13.8 3.2L14.25 4.55L15.6 5L14.25 5.45L13.8 6.8L13.35 5.45L12 5L13.35 4.55L13.8 3.2Z"
            fill="currentColor"
          />
        </svg>
      )
    case 'design':
      return (
        <svg viewBox="0 0 18 18" width="18" height="18" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="12" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.35" />
          <path d="M6 12L12 6M8.5 6H12V9.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'video':
      return <IconVideoGenerateOutlineRegular size={18} />
    case 'add':
      return <IconPlusOutlineRegular size={18} />
    case 'scene':
    case 'photo':
    case 'reference':
      return <IconImageOutlineRegular size={18} />
  }
}

/** Props for one structured Studio asset slot card. */
export interface StudioSlotCardProps {
  /** Localized role label shown inside the slot (for example "商品" or "角色"). */
  readonly label: string
  /** Accessible remove-button label when the slot holds a file. */
  readonly removeLabel: string
  /** Semantic role selecting the default empty-state glyph. */
  readonly kind?: StudioSlotKind | undefined
  /** Optional custom icon overriding `kind`. */
  readonly icon?: ReactNode | undefined
  /** Preview image URL when an image occupies this slot. */
  readonly previewUrl?: string | undefined
  /** Display filename for non-image files (such as a reference video) or image alt text. */
  readonly fileName?: string | undefined
  /** Accepted MIME types forwarded to the hidden file input. */
  readonly accept?: string | undefined
  /** Allow picking multiple files at once when this slot acts as an adder. */
  readonly multiple?: boolean | undefined
  /** Disable picking, dropping, and removal. */
  readonly disabled?: boolean | undefined
  /**
   * Open the file input and accept drops. Defaults to true.
   * Video passes false so the slot keeps its appearance without reading files.
   */
  readonly selectFiles?: boolean | undefined
  /** Receive files picked or dropped directly onto this slot. */
  readonly onSelectFiles: (files: readonly File[]) => void
  /** Clear the current asset from this slot. */
  readonly onRemove?: (() => void) | undefined
  /** Optional placement class on the slot container. */
  readonly className?: string | undefined
}

/**
 * Render an empty or filled asset-slot card supporting click-to-upload, drag-and-drop, and removal.
 * @param props - localized slot copy, asset preview, MIME filter, and file callbacks.
 * @returns the structured slot card element.
 */
export function StudioSlotCard({
  label,
  removeLabel,
  kind = 'product',
  icon,
  previewUrl,
  fileName,
  accept = 'image/png,image/jpeg,image/webp,image/gif',
  multiple = false,
  disabled = false,
  selectFiles = true,
  onSelectFiles,
  onRemove,
  className,
}: StudioSlotCardProps): ReactNode {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const filled = (previewUrl !== undefined && previewUrl !== '') || (fileName !== undefined && fileName !== '' && kind === 'video')

  const openPicker = (): void => {
    if (!selectFiles) return
    inputRef.current?.click()
  }

  const onDragOver = (event: DragEvent<HTMLElement>): void => {
    if (disabled) return
    event.preventDefault()
    event.stopPropagation()
    setDragging(true)
  }

  const onDragLeave = (event: DragEvent<HTMLElement>): void => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDragging(false)
  }

  const onDrop = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    setDragging(false)
    if (disabled || !selectFiles) return
    const dropped = Array.from(event.dataTransfer.files)
    if (dropped.length > 0) onSelectFiles(multiple ? dropped : dropped.slice(0, 1))
  }

  return (
    <div className={clsx(css.slot, className)} data-studio-slot={kind} data-filled={filled || undefined}>
      {!filled ? (
        <button
          type="button"
          className={css.empty}
          data-dragging={dragging || undefined}
          disabled={disabled}
          aria-label={label}
          onClick={openPicker}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <span className={css.icon}>{icon ?? defaultSlotGlyph(kind)}</span>
          <span className={css.label}>{label}</span>
        </button>
      ) : (
        <div
          className={css.filled}
          data-dragging={dragging || undefined}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <button
            type="button"
            className={css.filledButton}
            disabled={disabled}
            aria-label={label}
            onClick={openPicker}
          >
            {previewUrl !== undefined && previewUrl !== '' ? (
              <img src={previewUrl} alt={fileName ?? label} className={css.thumb} draggable={false} />
            ) : (
              <span className={css.filePreview}>
                <IconVideoGenerateOutlineRegular size={20} />
                <span className={css.fileName}>{fileName}</span>
              </span>
            )}
            <span className={css.filledCaption}>{label}</span>
          </button>
          {onRemove !== undefined && (
            <button
              type="button"
              className={css.remove}
              disabled={disabled}
              aria-label={removeLabel}
              onClick={(event) => {
                event.stopPropagation()
                onRemove()
              }}
            >
              <IconCloseOutlineRegular size={11} />
            </button>
          )}
        </div>
      )}
      {selectFiles && (
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          hidden
          onChange={(event) => {
            /* v8 ignore next -- HTMLInputElement.files is always a FileList on file inputs */
            const picked = event.target.files === null ? [] : Array.from(event.target.files)
            event.target.value = ''
            if (picked.length > 0) onSelectFiles(multiple ? picked : picked.slice(0, 1))
          }}
        />
      )}
    </div>
  )
}
