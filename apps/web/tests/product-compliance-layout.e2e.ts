/** Exercise the report's scroll layout in a browser with a long finding and long evidence. */
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'

it('keeps problem details visible while findings scroll and allows long details to scroll', async () => {
  const css = await readFile(new URL('../../../packages/media/ui-product-compliance/src/client/compliance.module.css', import.meta.url), 'utf8')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 600 } })
    await page.setContent(`<style>${css}</style><div class="report" style="height:500px"><div class="workbench">
      <div class="queuePanel"></div><div class="productPanel"><div class="productIntro">Product</div>
      <aside class="evidencePanel"><header class="paneHeader">Problem details</header><p style="height:1100px">Evidence</p><p>End of details</p></aside>
      <div class="productMain" style="height:1200px">Findings</div></div></div></div>`)
    const result = await page.evaluate(() => {
      const outer = document.querySelector<HTMLElement>('.productPanel')!
      const details = document.querySelector<HTMLElement>('.evidencePanel')!
      const before = details.getBoundingClientRect().top
      outer.scrollTop = 400
      const after = details.getBoundingClientRect().top
      details.scrollTop = details.scrollHeight
      return { before, after, outerScroll: outer.scrollTop, detailScroll: details.scrollTop }
    })
    expect(result.outerScroll).toBeGreaterThan(100)
    expect(Math.abs(result.after - result.before)).toBeLessThan(2)
    expect(result.detailScroll).toBeGreaterThan(100)
    await page.setViewportSize({ width: 390, height: 600 })
    expect(await page.locator('.evidencePanel').evaluate(element => getComputedStyle(element).position)).toBe('static')
    expect(await page.locator('.evidencePanel').evaluate(element => getComputedStyle(element).overflow)).toBe('visible')
  } finally {
    await browser.close()
  }
})
