/**
 * Optional Client Cordis service interface (`ctx.mediaLibrary`) for weak-coupled
 * consumer integrations (`ui-image2`, `ui-generate-video`, `video-remake`).
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/service
 */

import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {
  MediaAssetKind,
  MediaAssetRecord,
  MediaAssetRole,
  MediaLibraryView,
  MediaListQuery,
  SaveFromAttachmentRequest,
} from '@deepseek-ai/dsh-media-library/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Options passed when opening the modal media picker. */
export interface MediaPickerOptions {
  readonly title?: string | undefined
  readonly kinds?: readonly MediaAssetKind[] | undefined
  readonly preferredRoles?: readonly MediaAssetRole[] | undefined
  readonly multiple?: boolean | undefined
  readonly maxSelect?: number | undefined
  readonly allowSharedReadonly?: boolean | undefined
  readonly confirmLabel?: string | undefined
  readonly initialView?: MediaLibraryView | undefined
  readonly initialKind?: MediaAssetKind | 'all' | undefined
  readonly showOpenFullPage?: boolean | undefined
  readonly onOpenFullPage?: (() => void) | undefined
}

/** Payload delivered to a mode-owned intake handler when assets are inserted. */
export interface MediaIntakePayload {
  readonly asset: MediaAssetRecord
  readonly file: File
  readonly targetSlot?: 'source' | 'product' | 'person'
}

/** Optional Client Cordis service exposed as `ctx.mediaLibrary`. */
export interface ClientMediaLibraryService {
  readonly assets: ObservableSnapshot<readonly MediaAssetRecord[]>
  readonly subjects: ObservableSnapshot<readonly MediaAssetRecord[]>
  readonly openPicker: (options?: MediaPickerOptions) => Promise<readonly MediaAssetRecord[] | undefined>
  readonly saveAttachment: (input: SaveFromAttachmentRequest) => Promise<MediaAssetRecord | undefined>
  readonly saveFiles: (entries: readonly { readonly file: File; readonly role?: MediaAssetRole }[]) => Promise<void>
  readonly toggleFavoriteByKey: (contentKey: string, next?: boolean) => Promise<boolean | undefined>
  readonly fetchFile: (asset: MediaAssetRecord, signal?: AbortSignal) => Promise<File>
  readonly openPanel: (filter?: Partial<MediaListQuery>) => void
  readonly openSidebarTab: (sessionId: SessionId, filter?: Partial<MediaListQuery>) => void
  readonly registerPanelPickerHandler: (panelId: string, handler: () => void) => () => void
  readonly registerIntakeHandler: (
    sessionId: SessionId,
    handler: (items: readonly MediaIntakePayload[]) => boolean | Promise<boolean>,
  ) => () => void
  readonly insertIntoSession: (
    sessionId: SessionId,
    assets: readonly MediaAssetRecord[],
    options?: { readonly targetSlot?: 'source' | 'product' | 'person'; readonly focusToolId?: string },
  ) => Promise<void>
  readonly readDragAsset: (transfer: DataTransfer) => MediaAssetRecord | undefined
  readonly setSessionSlotMode: (sessionId: SessionId, mode: 'product' | 'both' | null) => () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    mediaLibrary?: ClientMediaLibraryService
  }
}
