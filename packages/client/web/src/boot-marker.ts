/**
 * Inline boot marker shared by the homepage and the framework-free boot page.
 * The style and markup are in the first HTML response so they paint before
 * parser-blocking scripts. BootPage adopts the same nodes.
 * @module @deepseek-ai/dsh-client-web/src/boot-marker
 */
import { en, zh } from './locales/boot.ts'

/** Phase painted by the marker before the application mounts. */
export type BootMarkerPhase = 'preparing' | 'loading'

/**
 * SpinKit three-bounce, one effect, MIT notice kept.
 * Copyright (c) 2015 Tobias Ahlin. https://github.com/tobiasahlin/SpinKit
 */
export const BOOT_MARKER_STYLE = `/*!
 * three-bounce from SpinKit (https://github.com/tobiasahlin/SpinKit)
 * Copyright (c) 2015 Tobias Ahlin
 * Released under the MIT License
 */
.dsh-boot{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;margin:0;background:#FFFFFF;color:#1F2937;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans",sans-serif}
.dsh-boot-card{display:flex;flex-direction:column;align-items:center}
.dsh-boot-wordmark{margin:0 0 16px;font-size:24px;font-weight:600;line-height:32px}
.dsh-boot-dots{display:flex;gap:6px;height:10px}
.dsh-boot-dot{width:10px;height:10px;border-radius:50%;background:currentColor;animation:dsh-boot-bounce 1.4s infinite ease-in-out both}
.dsh-boot-dot:nth-child(1){animation-delay:-0.32s}
.dsh-boot-dot:nth-child(2){animation-delay:-0.16s}
.dsh-boot-dot:nth-child(3){animation-delay:0s}
@keyframes dsh-boot-bounce{0%,80%,100%{transform:scale(0)}40%{transform:scale(1)}}
.dsh-boot-status{margin:12px 0 0;font-size:14px;line-height:20px;opacity:.75;text-align:center;max-width:480px;white-space:pre-wrap}
.dsh-boot-status>span{display:none}
[data-dsh-boot-phase="preparing"] [data-phase="preparing"],[data-dsh-boot-phase="loading"] [data-phase="loading"]{display:inline}
html[lang|="zh"] .dsh-boot-status [lang="en"]{display:none}
html:not([lang|="zh"]) .dsh-boot-status [lang="zh"]{display:none}
[data-dsh-boot-phase="failed"] .dsh-boot-dots{display:none}
@media (prefers-color-scheme:dark){html:not([data-ds-theme-source="light"]) .dsh-boot{background:#111827;color:#E5E7EB}}
html[data-ds-theme-source="dark"] .dsh-boot,body[data-ds-dark-theme] .dsh-boot{background:#111827;color:#E5E7EB}
html[data-ds-theme-source="light"] .dsh-boot{background:#FFFFFF;color:#1F2937}
@media (prefers-reduced-motion:reduce){.dsh-boot-dot{animation:none;opacity:.6}}`

/** Classic script that sets the document language before the marker paints. */
export const BOOT_LANG_SCRIPT = '<script>document.documentElement.lang=/^zh/i.test(navigator.language||"")?"zh":"en"</script>'

/** Element id of the inline boot style. */
export const BOOT_MARKER_STYLE_ID = 'dsh-boot-style'

/**
 * Markup for the marker inside `#root`.
 * @param phase - Initial status: preparing while a host starts, loading once HTML is the app page.
 * @returns One root element and its card.
 */
export function bootMarkerMarkup(phase: BootMarkerPhase): string {
  const status = (name: BootMarkerPhase, lang: 'zh' | 'en', text: string): string =>
    `<span data-phase="${name}" lang="${lang}">${text}</span>`
  return `<div class="dsh-boot" data-dsh-boot><div class="dsh-boot-card" data-dsh-boot-phase="${phase}"><div class="dsh-boot-wordmark" data-dsh-boot-wordmark>${zh['boot.wordmark']}</div><div class="dsh-boot-dots" data-dsh-boot-spinner><span class="dsh-boot-dot"></span><span class="dsh-boot-dot"></span><span class="dsh-boot-dot"></span></div><p class="dsh-boot-status" data-dsh-boot-status>${status('preparing', 'zh', zh['boot.preparing'])}${status('preparing', 'en', en['boot.preparing'])}${status('loading', 'zh', zh['boot.loading'])}${status('loading', 'en', en['boot.loading'])}</p></div></div>`
}

/**
 * Install the boot style when the document does not already contain it.
 * @param owner - Document that displays the marker.
 */
export function ensureBootMarkerStyle(owner: Document): void {
  if (owner.getElementById(BOOT_MARKER_STYLE_ID) !== null) return
  const style = owner.createElement('style')
  style.id = BOOT_MARKER_STYLE_ID
  style.textContent = BOOT_MARKER_STYLE
  owner.head.append(style)
}
