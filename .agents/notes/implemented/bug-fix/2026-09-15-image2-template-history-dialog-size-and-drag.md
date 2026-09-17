# Agent Note: Image2 template and history dialogs: card width, delete, and Windows drag

Status: implemented

English | [中文](2026-09-15-image2-template-history-dialog-size-and-drag.zh.md)

## Problem

The inspiration-template manager and the generation-history dialogs read as a narrow column. Per-row actions — including the trash control that retires a saved template — sit off the right edge of the card and are clipped. Dragging a card to rearrange the track works on macOS Chrome and fails on Windows Chrome, which is the browser the service-machine deployment actually uses.

This is presentation of the [saved-template and history dialogs](../feature/2026-09-14-image2-reroll-saved-templates-and-history.md); it does not change Host storage.

## Decision

**The Modal card is what is sized.** `Modal`'s dialog is `min(380px, 100%)` with `overflow: hidden`. A wider `contentClassName` on the inner region cannot grow that card, so the manager and history dialogs pass `className` onto the card itself (`720px` / `880px`, capped to the viewport) and scroll inside it. Saved-template rows keep the two-step delete; built-in templates remain code and have no delete control.

**Drag identity is a ref, and the track card is not a `<button>`.** `onDragOver` must `preventDefault` or the browser refuses the drop. Native `dragover` can fire before React commits the `onDragStart` state update, so the in-flight id lives in a ref. Chromium on Windows sets `-webkit-user-drag: none` on `<button>`, so the track card is a `role="button"` div with `-webkit-user-drag: element`. Nested row actions (`使用`, rename, delete) cancel `dragstart` so they keep their click. Thumbnails are `draggable={false}` so the image does not start a URL-drag instead of the card. A click some browsers still fire after a drag is ignored for one turn so rearranging a card does not also apply it.

`Alt` + arrow on a focused card remains the non-pointer arrangement.

## Alternatives considered

**Keep `contentClassName` width and drop `overflow: hidden` on `Modal`.** Every other Modal would then paint outside its card. The 380px default is the primitive's standing size; Image2 is the outlier and must name its own card width.

**Pointer-event reordering instead of HTML5 drag.** It would avoid the Windows `<button>` and `dragover` hazards entirely, and would be the next move if a remaining engine still refused HTML5 drag. It loses while the existing drag payload, keyboard twin, and tests can be made to work by not using a button as the drag source.

**Put the in-flight id only in `dataTransfer`.** Chromium leaves `getData` empty during `dragover`, so `preventDefault` cannot key off the payload. The ref is what `dragover` can actually read.

**A delete control on built-in templates.** Hiding a shipped card needs a durable hidden-id list the Host does not store today. Omitting it from `setTemplateOrder` puts it back on the tail of `image2TemplateCards`. That is a domain change, not a clipped-button bug.

## Consequences

- Windows Chrome can rearrange the track and the manager list the same way macOS Chrome already could.
- A saved template's delete control is visible in the manager because it is no longer clipped by a 380px card.
- Built-in templates still cannot be retired; only saved ones can.
- A drag that starts on `使用` / rename / delete does not write a new arrangement.

## Testing

`packages/client/ui-image2/tests/templates-dialog.client.spec.tsx` covers apply, Enter/Space, leftover-click suppression, nested-action dragstart, and manager arrangement.
