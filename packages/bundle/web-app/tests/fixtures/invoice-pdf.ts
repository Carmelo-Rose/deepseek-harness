/** Minimal selectable invoice with a local Unicode map and no external fonts. */
function stream(text: string) {
  return `<< /Length ${text.length} >>\nstream\n${text}\nendstream`
}

/** @returns An invoice with a leading-zero number and separate buyer and seller columns. */
export function invoicePdf(): Buffer {
  const lines = [
    [300, 380, '发票号码：00001234567890123456'],
    [30, 320, '名称：测试采购方'],
    [310, 320, '名称：测试供应商'],
  ] as const
  const glyphs = [...new Set(lines.flatMap(([, , text]) => Array.from(text)))]
  const code = (char: string) => (65 + glyphs.indexOf(char)).toString(16)
  const map = glyphs.map(char => `<${code(char)}> <${char.charCodeAt(0).toString(16).padStart(4, '0')}>`)
  const cmap = ['begincmap', '1 begincodespacerange', '<00> <FF>', 'endcodespacerange',
    `${map.length} beginbfchar`, ...map, 'endbfchar', 'endcmap'].join('\n')
  const content = lines.map(([x, y, text]) => `BT /F1 10 Tf ${x} ${y} Td <${Array.from(text).map(code).join('')}> Tj ET`).join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 420] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    stream(content),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>',
    stream(cmap),
  ]
  let pdf = '%PDF-1.7\n'
  const offsets = objects.map((object, index) => {
    const start = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return String(start).padStart(10, '0') + ' 00000 n \n'
  })
  const start = pdf.length
  pdf += `xref\n0 7\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  return Buffer.from(pdf, 'ascii')
}
