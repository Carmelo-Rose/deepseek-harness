/** Cross-check only explicitly labelled receipt names. Never use the other document as OCR input. */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { Fields } from './book.ts'

type Role = 'payer' | 'payee'

function name(value: string) {
  return value.replaceAll(/\s/gu, '').replaceAll('（', '(').replaceAll('）', ')')
}

function repair(input: string, observed: string): string | undefined {
  // The business type can wrap under a screenshot control. Never invent the continuation.
  const suffix = input.match(/(?:（个体工商户）|\(个体工商户\))$/u)?.[0] ?? ''
  const base = input.slice(0, input.length - suffix.length)
  const evidence = suffix ? observed.replace(/\(个体工商(?:户\))?$/u, '') : observed
  if (suffix && evidence === observed) return undefined
  if (!/^[\u3400-\u9fff]{5,100}$/u.test(evidence) || !/^[\u3400-\u9fff]+$/u.test(base)
    || evidence.length !== base.length || Array.from(base).filter((char, i) => char !== evidence[i]).length !== 1) return undefined
  return evidence + suffix
}

/** Report every correction and keep conflicts out of automatic allocation.
 * @param input Receipt fields supplied for registration.
 * @param readings OCR lines from separate resolutions of the same image.
 * @returns Verified and uncertain roles. An unreadable label gives no evidence.
 */
export function checkReceipt(
  input: Partial<Fields>,
  readings: string[][],
): { fields: Partial<Fields>; verified: Role[]; uncertain: Role[]; review: boolean; corrected: Role[] } {
  const fields = { ...input }
  const corrected: Role[] = []
  const verified: Role[] = []
  const uncertain: Role[] = []
  for (const key of ['payer', 'payee'] as const) {
    const label = key === 'payer' ? /^付款[人方](?:户名[：:·，,]?|[：:])/u : /^收款[人方](?:户名[：:·，,]?|[：:])/u
    const extract = (lines: string[]) => lines.map(name).filter(line => label.test(line))
      .map(line => line.replace(label, '').replace(/〈个体工商户\)$/u, '(个体工商户)'))
    const values = readings.slice(0, 2).map(extract)
    if (values.length < 2 || values.some(group => !group.length)) continue
    const expected = name(fields[key] ?? '')
    const agrees = (group: string[]) => group.length === 1 && group[0] === expected
    // A table rule can split a name. A third view can confirm the original reading, never decide a spelling dispute.
    const retry = readings[2]
    const confirmed = retry && /^[\u3400-\u9fff]{5,100}$/u.test(expected) && values.some(agrees)
      && values.some(group => group.length === 1 && /[|｜]/u.test(group[0] ?? '')) && agrees(extract(retry))
    if (expected && (values.every(agrees) || confirmed)
      && !/\([^)]*$/u.test(expected)) verified.push(key)
    else {
      uncertain.push(key)
      const observed = values[0]?.[0]
      if (!observed || !values.every(group => group.length === 1 && group[0] === observed)) continue
      const value = repair(fields[key]?.trim() ?? '', observed)
      if (value) {
        fields[key] = value
        corrected.push(key)
      }
    }
  }
  return { fields, verified, uncertain, review: uncertain.length > 0, corrected }
}

/** Join horizontally aligned name cells only when both vertical role headings are identifiable.
 * @param rows OCR lines prefixed with the first word's x, y and height.
 * @returns Original lines and any unambiguous role-labelled names.
 */
export function receiptLines(rows: string[]): string[] {
  const cells = rows.flatMap((row) => {
    const parts = /^(\d+),(\d+),(\d+),(.+)$/u.exec(row)
    return parts && Number(parts[3]) > 0 ? [{ x: Number(parts[1]), y: Number(parts[2]), h: Number(parts[3]), text: parts[4] ?? '' }] : []
  })
  const lines = cells.map(cell => cell.text)
  const labels = cells.filter(cell => cell.text === '户名')
  if (labels.length !== 2 || lines.some(line => /^[付收]款[人方]户名/u.test(line))) return lines
  const names = new Map<string, string>()
  for (const { x, y, h } of labels) {
    const headings = cells.filter(cell => cell.x < x && cell.x >= x - h * 6 && cell.y >= y - h && cell.y <= y + h * 3)
    const roles = headings.filter(cell => /^[付收]款[人方]?$/u.test(cell.text)
      || (/^[付收]$/u.test(cell.text) && headings.some(other => other.text === '人'
        && Math.abs(other.x - cell.x) <= h && other.y > cell.y)))
    const values = cells.filter(cell => cell.x > x + h && cell.x < x + h * 8 && Math.abs(cell.y - y) <= h)
    if (roles.length !== 1 || values.length !== 1) return lines
    const role = roles[0]
    const value = values[0]
    if (!role || !value) return lines
    names.set(role.text[0] ?? '', value.text)
  }
  if (names.size === 2) for (const [role, value] of names) lines.push(role + '款人户名：' + value)
  return lines
}

// Fixed program only. Image bytes go through stdin, never a shell argument or a temporary file.
const script = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$bridge=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
function Resolve-Operation($op,$type) { $bridge.MakeGenericMethod($type).Invoke($null,@($op)).GetAwaiter().GetResult() }
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('zh-Hans'))
$stream=[Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
$in=[Console]::OpenStandardInput()
$out=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForWrite($stream)
$in.CopyTo($out)
$out.Flush()
$stream.Seek(0)
$decoder=Resolve-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap=Resolve-Operation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result=Resolve-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
foreach($line in $result.Lines){
  $w=@($line.Words)[0].BoundingRect
  [Console]::WriteLine(("{0},{1},{2},{3}" -f [int]($w.X),[int]($w.Y),[int]($w.Height),$line.Text.Replace(' ','')))
}
`

function recognize(data: Buffer, signal: AbortSignal): Promise<string[]> {
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 10000, maxBuffer: 128 * 1024, signal, encoding: 'utf8', cwd: process.env.SystemRoot },
      (error, stdout) => {
        if (error) reject(/* plain-error: local failure; no coded HarnessError contract. */ new Error(error.message, { cause: error }))
        else resolve(receiptLines(stdout.split(/\r?\n/u)))
      })
    child.stdin?.on('error', () => child.kill())
    child.stdin?.end(data)
  })
}

/** Run Windows Chinese OCR outside the ledger transaction, with bounded image sizes.
 * @param data Original image bytes.
 * @param signal Registration cancellation.
 * @returns Label readings or no evidence on unsupported hosts.
 */
export async function readReceipt(data: Uint8Array, signal: AbortSignal): Promise<string[][]> {
  signal.throwIfAborted()
  if (process.platform !== 'win32') return []
  const result: string[][] = []
  try {
    const { default: sharp } = await import('sharp')
    const image = sharp(data, { limitInputPixels: 24000000 }).autoOrient().flatten({ background: 'white' })
    const { width, height } = await image.metadata()
    const edge = Math.max(width, height)
    const scan = async (size: number) => {
      signal.throwIfAborted()
      const png = await image.clone().resize(size, size, { fit: 'inside' }).png().toBuffer()
      signal.throwIfAborted()
      result.push(await recognize(png, signal))
    }
    await scan(Math.min(edge * 2, 2200))
    await scan(Math.min(edge * 3, 3200))
    if (result.some(lines => lines.some(line => /^[付收]款[人方].*[|｜]/u.test(line)))) {
      await scan(Math.min(Math.round(edge * 1.25), 1800))
    }
    return result
  } catch (error) {
    signal.throwIfAborted()
    if (!(error instanceof Error)) throw error
    return result.length === 2 ? result : []
  }
}
