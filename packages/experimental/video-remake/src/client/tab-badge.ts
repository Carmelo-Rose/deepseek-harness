/** Browser tab title count prefix and favicon dot for unread video remake activity. */

const prefixPattern = /^\(\d+\) /u
const fallbackDangerColor = '#e5484d'
const iconSize = 64
const dotRadius = 14
const dotCenterX = 48
const dotCenterY = 16

/** Reactive count source driving the browser tab badge. */
export interface TabBadgeSource {
  subscribe(this: void, listener: () => void): () => void
  get(this: void): number
}

/**
 * Project the current unread/pending count onto `document.title` and the page favicon.
 * Re-applies the `(N) ` prefix when the host frame rewrites the title, and restores the
 * original title and favicon on disposal.
 * @param source - reactive total count across deliveries and operator pending tasks.
 * @returns disposer that stops observing and restores the unbadged tab state.
 */
export function startTabBadge(source: TabBadgeSource): () => void {
  let disposed = false
  let applyingTitle = false
  let currentCount = 0
  let faviconGeneration = 0
  let badged = false
  let loadingFavicon = false

  const iconLink = document.querySelector<HTMLLinkElement>('link[rel~="icon"]')
  const originalAttrHref = iconLink?.getAttribute('href') ?? null
  const originalResolvedHref = iconLink !== null && originalAttrHref !== null ? iconLink.href : null

  const applyTitle = (count: number): void => {
    const base = document.title.replace(prefixPattern, '')
    const desired = count > 0 ? `(${String(count)}) ${base}` : base
    if (document.title === desired) return
    applyingTitle = true
    try {
      document.title = desired
    } finally {
      applyingTitle = false
    }
  }

  const restoreFavicon = (): void => {
    faviconGeneration++
    loadingFavicon = false
    badged = false
    if (iconLink !== null && originalAttrHref !== null && iconLink.getAttribute('href') !== originalAttrHref) {
      iconLink.setAttribute('href', originalAttrHref)
    }
  }

  const applyFavicon = (count: number): void => {
    if (iconLink === null || originalResolvedHref === null) return
    if (count <= 0) {
      restoreFavicon()
      return
    }
    if (badged || loadingFavicon) return
    loadingFavicon = true
    const generation = ++faviconGeneration
    const image = new Image()
    image.onload = () => {
      loadingFavicon = false
      if (disposed || generation !== faviconGeneration || currentCount <= 0) return
      const canvas = document.createElement('canvas')
      canvas.width = iconSize
      canvas.height = iconSize
      const context = canvas.getContext('2d')
      if (context === null) return
      context.drawImage(image, 0, 0, iconSize, iconSize)
      const dangerColor = getComputedStyle(document.documentElement)
        .getPropertyValue('--dsw-alias-state-error-primary').trim() || fallbackDangerColor
      context.beginPath()
      context.arc(dotCenterX, dotCenterY, dotRadius, 0, Math.PI * 2)
      context.fillStyle = dangerColor
      context.fill()
      iconLink.setAttribute('href', canvas.toDataURL('image/png'))
      badged = true
    }
    image.onerror = () => {
      loadingFavicon = false
    }
    image.src = originalResolvedHref
  }

  const sync = (): void => {
    if (disposed) return
    const raw = source.get()
    currentCount = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
    applyTitle(currentCount)
    applyFavicon(currentCount)
  }

  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver(() => {
      if (!disposed && !applyingTitle) applyTitle(currentCount)
    })
    : null
  observer?.observe(document.head, { subtree: true, childList: true, characterData: true })

  const unsubscribe = source.subscribe(sync)
  sync()

  return () => {
    if (disposed) return
    disposed = true
    observer?.disconnect()
    unsubscribe()
    currentCount = 0
    applyTitle(0)
    restoreFavicon()
  }
}
