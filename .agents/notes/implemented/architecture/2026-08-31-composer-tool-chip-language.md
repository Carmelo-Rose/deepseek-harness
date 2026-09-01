# Agent Note: One chip language for the composer tool row

Status: implemented

English | [中文](2026-08-31-composer-tool-chip-language.zh.md)

## Problem

`conversation.input.left` was a dumb list slot: every composer tool plugin appended a free-form component and the bar owned nothing but the flexbox. Three consequences had accumulated.

The row did not scale. `InputBar.module.css` `.row` sets `flex-wrap: wrap`, so a fourth chip crowded the model selector and a fifth wrapped the send button onto a second line. The owner could not fold, because it knew neither how many entries existed nor what any of them was called.

The chips were not one language. `Image2Chip` had grown a segmented pill with its own `.pill`/`.segment`/`.rule`/`.exit` rules, while `ProductPipelineChip` was a bare `<button>` with no stylesheet at all — a browser-default grey box next to `PermissionSelect`'s `.trigger` and `PlanModeControl`'s `.chip`.

The product-set panel was broken outright. `ProductPipelineDock.module.css` referenced `--dsw-alias-bg-l1` and `--dsw-alias-label-error`, neither of which `ui-theme` defines. An undefined custom property makes the whole declaration invalid at computed-value time, so the panel's background never painted and the scrolling conversation showed through it.

## Decision

The composer tool row is a bar-owned surface with one chip grammar and one focus rule.

**The bar owns the row.** `'conversation.input.left'` is declared by `conversation.composer.bar`, not by the `conversation` shell, so `InputBar` renders it directly; `ConversationRoot` no longer passes a `leftItems` node. Every entry MUST declare a `label`. `apply.ts` projects the slot ledger into a `ComposerTool[]` roster store — the same `slots.subscribe` + `ctx.locale.subscribe` projection the View tabs already use — and hands it to each entry as owner currency, because the bar names tools in menus that never mount them.

**Overflow before drill-in.** Unfocused, the row plants the first `COMPOSER_TOOL_CHIP_LIMIT = 3` entries inline and folds the rest into one "More N" menu. The limit is a layout constant beside the row, not configuration: it is what the card's own width carries before the send button wraps.

**Focus is the single source of "this mode is on".** `ComposerToolFocusRegistry` holds one `string | null` per session, reachable by plugins as `ctx.conversation.toolFocus` and by the bar as an inject hook. An entry takes or releases it through its own inject face; while it is held, the row renders that entry alone through `RenderOpts.only`, so the mode's segments own the row width. A focus naming no registered tool reads as no focus, so an unloaded plugin cannot strand the row.

Image2's store lost its `active` field and `setActive` action, and `ProductPipelineStore` lost `active` entirely (it now remembers only `selectedPath`). The double source of truth was the actual root of the confusion; the stores now carry only the settings a mode runs with.

**One chip implementation.** `ModeChip` in `ui-primitives` is it: an outline segment while idle, the `--dsw-alias-state-business-*` fill while focused (the same "mode engaged" reading `PlanModeControl` gives with `state-warn-*`). Its parts are `ModeChip.Segment` with `kind: 'identity' | 'target' | 'param'`, `ModeChip.Back`, and `ModeChip.Exit`. A segment becomes a menu trigger by carrying an `expanded` prop — supplying it is what adds the chevron and the menu ARIA, so a plain action segment cannot accidentally claim to open a menu. A hairline separates the target group from the parameter group, because "what this mode acts on" and "how it runs" are different choices. Narrow rows shed parameter text first, then target and identity text, and only for segments that carry a glyph; back and exit never collapse, so the mode always stays leavable.

`ModeChip.Back` owns its tool menu rather than taking a callback: with the roster in owner currency, every focused chip would otherwise re-implement the same popover. It exists because full drill-in hides the other chips — without it, switching tools would mean exiting first.

**Product-set moved onto the chip.** Its target segment opens a `Menu` whose new `header` slot — the symmetric twin of the existing `footer` — carries the search field. `ProductPipelineDock` and its `conversation.input.dock` registration are deleted, which removes the transparent panel rather than repainting it.

**A gate replaces the class of bug.** `scripts/verify-client-css-tokens.ts` asserts that every `var(--dsw-…)` in `packages/*/*/src/**/*.module.css` resolves to a definition in `ui-theme`'s stylesheets or in the same sheet. It rejected the two product-set references plus seven more undefined tokens across `ui-settings-plugins`, `ui-jobs`, `ui-agent-preset`, `ui-chat`, `ui-tool`, and `client-ui-agent-team`; all are repointed at defined tokens. The gate runs in the `client-css-tokens` leaf of `ci-static`, `ci-primary`, `check-all`, and `hygiene`.

## Alternatives considered

**Keep the flat list and widen the composer.** The row is already at the card's width budget with the access, plan, and model seats; widening trades a fixable layout problem for an unfixable one on narrow viewports, and still leaves each plugin inventing its own chip.

**Scroll the tool row horizontally instead of folding.** A scrollport hides controls behind a gesture with no affordance, and the row is 28px tall — there is nowhere to put a scrollbar that reads as one. The overflow menu names what is hidden.

**Give the product-set chip a popover of its own instead of `Menu.header`.** That is the third hand-rolled popover in the composer and would not have been reachable by the next plugin. `footer` already existed; adding its mirror is the smaller change and the one AGENTS.md's symmetry rule points at.

**Keep `active` in each plugin store and let the bar read it.** The bar cannot import its registrants — the dependency runs plugin → `ui-conversation`, never back — so this needs a registry regardless. Keeping the flag too would preserve exactly the two-writer state that made the current behavior hard to reason about.

**Pass `setFocus` as owner currency rather than through inject.** Focus is a request against a session-addressed registry, which is what an inject face is for; owner props carry point-in-time values the bar already computed. The roster and `focusedId` ride owner currency for that reason, and the write does not.

**Fix the two undefined tokens without adding a gate.** The same bug existed in five other packages that nobody had noticed, which is the argument for the gate rather than against it.

**Let `var(--x, fallback)` satisfy the gate.** A fallback keeps the declaration valid, so this is defensible — but it also lets a typo pass silently forever. Four sites used a `--dsw-font-mono` that never existed; they now name `--ds-font-family-code`, which does.

## Testing

`InputBar` covers the row states: everything inline under the cap, "More N" past it with the menu taking focus, the focused entry rendered alone with the roster and focus in its owner share, and an unknown focus falling back to the full row. `ModeChip` has its own spec for idle vs. menu segments, the disabled cases, tool switching, and Escape. The product-set spec drives the picker end to end — focus request, exit, tool switch, filter, selection, cache hit, refresh, and each empty/failed status row — and the loader-composition spec asserts the single surviving registration. `verify-client-css-tokens` has a spec proving it rejects an undefined reference and accepts theme-defined and sheet-local ones.

## Consequences

The row now folds instead of wrapping, and a new composer tool plugin gets the chip language, the overflow behavior, and the tool switcher by registering with a `label` and calling `setFocus`.

`'conversation.input.left'` changed owner: `ComposerToolOwnerProps` adds `tools` and `focusedId` to `InputZone`, entries must declare `label`, and its parent declaration moved to `conversation.composer.bar` (the generated slot catalog records the new `declaredBy`). `ComposerBarOwnerProps.leftItems` is gone. Registrants that kept their own engaged flag must drop it; the focus registry is authoritative.

`InputBar` now selects the whole `SessionSnapshot` to build the tool row's owner currency, where it previously read individual fields — a wider subscription for the bar in exchange for the row no longer being assembled a level up.

The two undefined-token fixes in `ui-settings-plugins` and the seven elsewhere change rendering: those declarations were inert and now paint. Each was repointed at the nearest defined token in the same family, not at a new value.
