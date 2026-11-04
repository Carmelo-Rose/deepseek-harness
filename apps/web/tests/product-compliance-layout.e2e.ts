/** Exercise report reflow and inline evidence with the feature's actual stylesheet. */
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'

it('keeps product selection and expanded evidence usable across report widths', async () => {
  const css = await readFile(new URL('../../../packages/media/ui-product-compliance/src/client/compliance.module.css', import.meta.url), 'utf8')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 700 } })
    await page.setContent(`<style>body { margin: 0; } ${css}</style>
      <section class="report" aria-label="Report" style="width:800px;height:600px;padding:0">
        <div class="productSelector"><button aria-label="Choose product">Product A</button></div>
        <div class="workbench" data-single="false">
          <section class="queuePanel" aria-label="Products"><button>Product A</button><button>Product B</button></section>
          <section class="productPanel" aria-label="Selected product">
            <header class="productHeader"><h3>${'Long product name '.repeat(12)}</h3><span>Completed</span></header>
            <div class="productMain"><div class="problemList"><div class="findingItem" data-open="true">
              <button class="findingOption" aria-expanded="true"><span class="findingSummary">Correct the product name</span><span class="findingPosition">Main image 1</span></button>
              <div class="findingDetails" role="region" aria-label="Finding details"><section class="evidenceText">
                <h4>Original text</h4><blockquote tabindex="0">${'Original evidence with a long file name. '.repeat(80)}</blockquote>
                <p>${'A_long_original_filename_'.repeat(20)}.png</p>
              </section><p>Change the name to match the product</p></div>
            </div></div><div class="uncheckedChecks"><details class="quietRows"><summary>1 check unavailable</summary><p>Try this check again</p></details><button>Retry</button></div></div>
          </section>
        </div>
      </section>`)
    const report = page.getByRole('region', { name: 'Report', exact: true })
    const queue = page.getByRole('region', { name: 'Products', exact: true })
    const product = page.getByRole('region', { name: 'Selected product', exact: true })
    const selector = page.getByRole('button', { name: 'Choose product' })
    const detail = page.getByRole('region', { name: 'Finding details' })
    expect(await queue.isVisible()).toBe(true)
    expect(await selector.isVisible()).toBe(false)
    const queueBounds = await queue.boundingBox()
    const productBounds = await product.boundingBox()
    expect(queueBounds).not.toBeNull()
    expect(productBounds).not.toBeNull()
    expect(productBounds!.x).toBeGreaterThanOrEqual(queueBounds!.x + queueBounds!.width)
    expect(await detail.isVisible()).toBe(true)
    await detail.locator('blockquote').evaluate((element) => { element.scrollTop = element.scrollHeight })
    expect(await detail.locator('blockquote').evaluate(element => element.scrollTop)).toBeGreaterThan(0)

    await report.evaluate((element) => { element.style.width = '759px' })
    await expect.poll(() => selector.isVisible()).toBe(true)
    expect(await queue.isVisible()).toBe(false)
    expect(await detail.isVisible()).toBe(true)
    await report.evaluate((element) => { element.style.width = '760px' })
    await expect.poll(() => queue.isVisible()).toBe(true)
    expect(await selector.isVisible()).toBe(false)

    await page.setViewportSize({ width: 390, height: 700 })
    await report.evaluate((element) => { element.style.width = '100%'; element.style.height = 'auto' })
    await expect.poll(() => selector.isVisible()).toBe(true)
    await detail.scrollIntoViewIfNeeded()
    const mobile = await detail.boundingBox()
    expect(mobile).not.toBeNull()
    expect(mobile!.x).toBeGreaterThanOrEqual(0)
    expect(mobile!.x + mobile!.width).toBeLessThanOrEqual(390)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await retry.scrollIntoViewIfNeeded()
    expect(await retry.isVisible()).toBe(true)
    await page.locator('summary').filter({ hasText: '1 check unavailable' }).focus()
    await page.keyboard.press('Tab')
    expect(await retry.evaluate(element => element === document.activeElement)).toBe(true)

    await page.setViewportSize({ width: 1280, height: 700 })
    await report.evaluate((element) => {
      element.style.width = '800px'
      element.querySelector('.productSelector')?.remove()
      element.querySelector('.queuePanel')?.remove()
      element.querySelector('.workbench')?.setAttribute('data-single', 'true')
    })
    const single = await product.boundingBox()
    expect(single).not.toBeNull()
    expect(single!.width).toBeGreaterThan(790)
    expect(await page.getByRole('complementary').count()).toBe(0)
  } finally {
    await browser.close()
  }
})
