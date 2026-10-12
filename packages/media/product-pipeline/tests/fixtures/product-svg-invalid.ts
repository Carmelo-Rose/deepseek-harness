import { rasterizeProductSvg } from '../../src/fonts.ts'
import { assertProductXmlCharacters } from '../../src/product-svg.ts'
import { EMPTY_PRODUCT_PARAMETERS, normalizeProductParameters } from '../../src/parameters.ts'

const wrap = (text: string): Buffer => Buffer.from(`<svg width="80" height="80"><text>${text}</text></svg>`)
const inputs = [wrap('bad\0text'), wrap('bad\u0001text'), wrap('&#0;'), wrap('&#x1;'), wrap('&missing;'),
  Buffer.from('<svg width="80" height="80"><text></svg>'), Buffer.from('<not-svg/>'),
  Buffer.from('<svg width="80" height="80"/><svg/>'), Buffer.from('<svg width="0" height="80"/>'),
  Buffer.from('<svg width="80" height="80"><!-- a--b --></svg>'),
  Buffer.from('<svg width="80" height="80"><!--a---></svg>'),
  Buffer.from('<!DOCTYPE svg [<!ENTITY a "text">]><svg width="80" height="80"/>'),
  Buffer.from([0xff, 0xfe]),
]
let rejected = 0
for (const input of inputs) {
  try {
    await rasterizeProductSvg(input)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    rejected++
  }
}
for (const code of ['A\0B', 'A\u0001B', 'A\ud800B']) {
  try {
    const parameters = normalizeProductParameters({ ...EMPTY_PRODUCT_PARAMETERS, code })
    assertProductXmlCharacters(parameters.code)
    await rasterizeProductSvg(wrap(parameters.code))
  } catch (error) {
    if (!(error instanceof Error)) throw error
    rejected++
  }
}
const valid = await rasterizeProductSvg(wrap('中文 ABC 123 &amp;'))
console.log(JSON.stringify({ rejected, expected: inputs.length + 3, pngBytes: valid.length }))
