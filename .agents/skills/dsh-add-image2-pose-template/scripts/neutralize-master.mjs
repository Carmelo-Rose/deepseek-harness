#!/usr/bin/env node
/**
 * Drive the MONO_IMAGE vendor to neutralize one pose reference into a
 * pattern-free blank master.
 *
 * Deliberately outside the test lanes: it needs a real API key, it bills per
 * call, and its output is not deterministic, so no gate can assert on it.
 * Wire shape is copied from `packages/media/image-generation/src/index.ts` —
 * `POST /v1/api/generate`, then poll `GET /v1/api/result?id=<task>` whenever
 * the reply carries a task id instead of a URL.
 *
 * Usage:
 *   node .agents/skills/dsh-add-image2-pose-template/scripts/neutralize-master.mjs \
 *     --image ./scratch/refs/roll-collar.jpg --prompt ./scratch/prompts/roll-collar.txt \
 *     --out ./scratch/candidates --n 4
 *
 * Environment: MONO_IMAGE_BASE_URL, MONO_IMAGE_API_KEY (`set -a && . ./.env && set +a`).
 *
 * One call sees ONE geometry source. Never pass a second image as a color or
 * style sample: the model copies the sample's pose along with its color.
 * Colors belong in the prompt as hex text.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const GENERATE_PATH = '/v1/api/generate'
const RESULT_PATH = '/v1/api/result'
const POLL_INTERVAL_MS = 3_000
/** Default polling budget. `quality=high` routinely runs past 180s; below that it times out silently. */
const DEFAULT_BUDGET_MS = 360_000

const MEDIA_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }

/** Read one single-valued `--name value` flag. */
function flag(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index < 0 ? fallback : process.argv[index + 1]
}

/** Join a base URL and a path without doubling or dropping the separator. */
function endpoint(baseUrl, suffix) {
  return new URL(suffix.replace(/^\//u, ''), baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString()
}

/** Pull the result image URL out of one vendor reply, across its documented spellings. */
function imageUrl(data) {
  const first = Array.isArray(data.results) ? data.results[0] : undefined
  if (first && typeof first === 'object') {
    const value = first.url ?? first.imageUrl ?? first.image_url
    if (typeof value === 'string') return value
  }
  for (const value of [data.url, data.imageUrl, data.data?.url]) {
    if (typeof value === 'string') return value
  }
  return undefined
}

/** Pull the async task id out of one generate reply. */
function taskId(data) {
  for (const value of [data.id, data.task_id, data.data?.id]) {
    if (typeof value === 'string') return value
  }
  return undefined
}

const wait = ms => new Promise(resolve => { setTimeout(resolve, ms) })

/** Poll the result endpoint until a URL appears or the budget runs out. */
async function poll(baseUrl, apiKey, id, budgetMs) {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    await wait(POLL_INTERVAL_MS)
    const url = new URL(endpoint(baseUrl, RESULT_PATH))
    url.searchParams.set('id', id)
    let response
    try {
      response = await fetch(url, { headers: { authorization: `Bearer ${apiKey}` }, redirect: 'error' })
    } catch {
      continue // A transient poll failure never re-submits generate.
    }
    if (!response.ok) continue
    const body = await response.json().catch(() => null)
    if (body === null) continue
    const found = imageUrl(body)
    if (found !== undefined) return found
    process.stdout.write('.')
  }
  throw new Error(`neutralize-master: task ${id} did not finish within ${String(Math.round(budgetMs / 1000))}s; raise --budget`)
}

/** Submit one generate call and return the finished image URL. */
async function generate(options) {
  const response = await fetch(endpoint(options.baseUrl, GENERATE_PATH), {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
    body: JSON.stringify({
      model: options.model,
      prompt: options.prompt,
      images: [options.image],
      aspectRatio: options.ratio,
      quality: options.quality,
      replyType: 'async',
    }),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || body === null) {
    const detail = body === null ? await response.text().catch(() => '') : JSON.stringify(body)
    throw new Error(`neutralize-master: generate failed with HTTP ${String(response.status)}: ${detail}`)
  }
  const direct = imageUrl(body)
  if (direct !== undefined) return direct
  const id = taskId(body)
  if (id === undefined) throw new Error(`neutralize-master: reply carried neither an image nor a task id: ${JSON.stringify(body)}`)
  return await poll(options.baseUrl, options.apiKey, id, options.budgetMs)
}

async function main() {
  const baseUrl = flag('base-url', process.env.MONO_IMAGE_BASE_URL)
  const apiKey = process.env.MONO_IMAGE_API_KEY
  if (!baseUrl || !apiKey) {
    throw new Error('neutralize-master: set MONO_IMAGE_BASE_URL and MONO_IMAGE_API_KEY (try `set -a && . ./.env && set +a`)')
  }
  const imagePath = flag('image')
  const promptPath = flag('prompt')
  const out = flag('out', './scratch/candidates')
  if (imagePath === undefined || promptPath === undefined) {
    throw new Error('neutralize-master: pass --image <geometry source> --prompt <prompt file> [--out <dir>] [--n 4]')
  }
  const count = Number(flag('n', '1'))
  if (!Number.isInteger(count) || count < 1) throw new Error(`neutralize-master: --n expects a positive integer, got ${String(count)}`)
  const budgetMs = Number(flag('budget', String(DEFAULT_BUDGET_MS / 1000))) * 1000
  const extension = path.extname(imagePath).toLowerCase()
  const mediaType = MEDIA_TYPES[extension]
  if (mediaType === undefined) throw new Error(`neutralize-master: unsupported source extension ${extension}`)
  const options = {
    baseUrl,
    apiKey,
    model: flag('model', 'gpt-image-2.5'),
    ratio: flag('ratio', '3:4'),
    quality: flag('quality', 'high'),
    prompt: await readFile(promptPath, 'utf8'),
    image: { mediaType, data: (await readFile(imagePath)).toString('base64') },
    budgetMs,
  }
  await mkdir(out, { recursive: true })
  const slug = path.basename(imagePath, extension)
  let failures = 0
  for (let index = 1; index <= count; index += 1) {
    process.stdout.write(`${slug} candidate ${String(index)}/${String(count)} `)
    try {
      const url = await generate(options)
      const image = await fetch(url, { redirect: 'error' })
      if (!image.ok) throw new Error(`download failed with HTTP ${String(image.status)}`)
      const file = path.join(out, `${slug}-${String(index).padStart(2, '0')}.png`)
      await writeFile(file, Buffer.from(await image.arrayBuffer()))
      console.log(` → ${file}`)
    } catch (error) {
      failures += 1
      console.log(` → FAILED: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  console.log(`open every candidate next to the ORIGINAL business reference before choosing; the filename is the request, not the result`)
  if (failures === count) process.exitCode = 1
}

await main()
