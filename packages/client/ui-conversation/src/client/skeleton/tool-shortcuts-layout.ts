/** Content-sized shortcut overflow; hidden entries retain their mounted state. */

/**
 * Fit idle pins in one row, always retaining a selected tool and the overflow launcher.
 * CSS cannot count differently sized plugin contributions or build their overflow menu.
 * @param row - flex container whose direct children are tool entries and the More anchor.
 * @param publish - receive the ordered visible tool ids after each geometry change.
 * @returns disposer for resize, content, and font notifications.
 */
export function observeToolShortcuts(row: HTMLElement, publish: (ids: readonly string[]) => void): () => void {
  const measure = (): void => {
    const entries = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-tool-id]'))
    const more = row.querySelector<HTMLElement>(':scope > [data-tools-more]')
    if (more === null) return
    const focused = entries.find(entry => entry.dataset.focused === 'true')
    const before = document.activeElement
    row.setAttribute('data-measuring', '')
    more.hidden = false
    for (const entry of entries) entry.hidden = false
    const moreWidth = more.getBoundingClientRect().width
    row.style.setProperty('--dsh-shortcuts-min-width', `${entries.length === 0 ? 0 : moreWidth}px`)
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0
    const available = row.getBoundingClientRect().width
    const candidates = entries.filter(entry => entry.dataset.pinned === 'true')
    const widths = new Map(candidates.map(entry => [entry, entry.getBoundingClientRect().width]))
    const total = [...widths.values()].reduce((sum, width) => sum + width, 0) + Math.max(0, candidates.length - 1) * gap
    const needsMore = candidates.length < entries.length || total > available
    let remaining = available - (needsMore ? moreWidth + gap : 0)
    const visible: string[] = []
    let full = false
    for (const entry of entries) {
      const width = widths.get(entry)
      const show = focused === undefined
        ? !full && width !== undefined && width <= remaining
        : entry === focused
      if (show) {
        visible.push(entry.getAttribute('data-tool-id') ?? '')
        remaining -= (width ?? 0) + gap
      } else if (width !== undefined && focused === undefined) full = true
      entry.hidden = !show
      entry.inert = !show
    }
    more.hidden = visible.length === entries.length
    row.removeAttribute('data-measuring')
    if (before instanceof HTMLElement && entries.some(entry => entry.hidden && entry.contains(before))) {
      more.querySelector('button')?.focus()
    }
    publish(visible)
  }
  const resize = new ResizeObserver(measure)
  resize.observe(row)
  for (const entry of row.children) resize.observe(entry)
  const mutation = new MutationObserver(measure)
  mutation.observe(row, { childList: true, subtree: true, characterData: true })
  const fonts = document.fonts
  fonts.addEventListener('loadingdone', measure)
  measure()
  return () => {
    resize.disconnect()
    mutation.disconnect()
    fonts.removeEventListener('loadingdone', measure)
  }
}
