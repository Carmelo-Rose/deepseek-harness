/** Cross-check only explicitly labelled receipt names. Never use the other document as OCR input. */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { Fields } from './book.ts'

type Role = 'payer' | 'payee'

function name(value: string) {
  return value.replaceAll(/\s/gu, '').replaceAll('（', '(').replaceAll('）', ')')
}

/** Compare independent renderings without silently changing an operator's or model's reading.
 * @param fields Receipt fields supplied for registration.
 * @param readings OCR lines from separate resolutions of the same image.
 * @returns Verified and uncertain roles. An unreadable label gives no evidence.
 */
export function checkReceipt(fields: Partial<Fields>, readings: string[][]) {
  const verified: Role[] = []
  const uncertain: Role[] = []
  for (const key of ['payer', 'payee'] as const) {
    const label = key === 'payer' ? /^付款[人方]户名[：:·，,]?/u : /^收款[人方]户名[：:·，,]?/u
    const values = readings.map(lines => lines.map(name).filter(line => label.test(line)).map(line => line.replace(label, '')))
    if (values.length < 2 || values.some(group => !group.length)) continue
    const expected = name(fields[key] ?? '')
    if (expected && values.every(group => group.length === 1 && group[0] === expected)
      && !/\([^)]*$/u.test(expected)) verified.push(key)
    else uncertain.push(key)
  }
  return { fields, verified, uncertain, review: uncertain.length > 0, corrected: [] }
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
foreach($line in $result.Lines){[Console]::WriteLine($line.Text.Replace(' ',''))}
`

function recognize(data: Buffer, signal: AbortSignal): Promise<string[]> {
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 10000, maxBuffer: 128 * 1024, signal, encoding: 'utf8', cwd: process.env.SystemRoot },
      (error, stdout) => error ? reject(error) : resolve(stdout.split(/\r?\n/u)))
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
  try {
    const { default: sharp } = await import('sharp')
    const image = sharp(data, { limitInputPixels: 24000000 }).autoOrient().flatten({ background: 'white' })
    const { width, height } = await image.metadata()
    const edge = Math.max(width, height)
    const result: string[][] = []
    for (const size of [Math.min(edge * 2, 2200), Math.min(edge * 3, 3200)]) {
      signal.throwIfAborted()
      const png = await image.clone().resize(size, size, { fit: 'inside' }).png().toBuffer()
      signal.throwIfAborted()
      result.push(await recognize(png, signal))
    }
    return result
  } catch (error) {
    signal.throwIfAborted()
    if (!(error instanceof Error)) throw error
    return []
  }
}
