/**
 * Row-control class names that session actions render.
 *
 * The `rows` domain owns these stylesheets. Session actions reuse seven of those
 * control classes and redefine none of them, so the names cross through this
 * contract rather than a sibling domain importing `rows/` directly. `Rows` and
 * `WorkspaceBrowser` declare same-named controls at different metrics, so each
 * export carries its owning sheet in its name.
 * @module
 */
import rowsCss from '../rows/Rows.module.css'
import browserCss from '../rows/WorkspaceBrowser.module.css'

/** The 16 px square icon button the session rows render. */
export const rowIconButtonClass = rowsCss.iconButton
/** The pin action that remains visible on a pinned Session row. */
export const pinnedSessionActionClass = rowsCss.pinnedAction
/** The activity marker on an archived row. */
export const archiveActivityClass = browserCss.archiveActivity
/** The delete row action. */
export const deleteActionClass = browserCss.deleteAction
/** The status line a delete action reports. */
export const deleteStatusClass = browserCss.deleteStatus
/** The pill rename field. */
export const renameInputClass = browserCss.renameInput
/** The error line under a rejected rename. */
export const renameErrorClass = browserCss.renameError
