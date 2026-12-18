/** Sidebar glyph for the media library main panel. */

import type { ReactNode } from 'react'
import { IconImageOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the media library glyph at the size the sidebar asks for.
 * @param props - requested edge length and whether the panel is selected.
 * @returns the icon element.
 */
export function MediaLibraryPanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <IconImageOutlineRegular size={size} />
}
