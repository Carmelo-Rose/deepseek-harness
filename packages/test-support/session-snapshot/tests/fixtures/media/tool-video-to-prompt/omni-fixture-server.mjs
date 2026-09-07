/**
 * Deterministic loopback HTTP fixture for the tool-video-to-prompt scenarios:
 * a minimal OpenAI-compatible `/chat/completions` endpoint on a fixed port
 * returning a fixed bilingual shot breakdown, so the composition drives the
 * REAL `fetch` without external network. The port is fixed because the
 * configured `baseUrl` is part of the recorded transcript.
 *
 * The endpoint rejects any request that does not carry a `video_url` content
 * block, so a successful driver call is itself the wire-protocol assertion.
 * @module tool-video-to-prompt fixtures
 */
import { createServer } from 'node:http'

/** Fixed loopback port the composition points the omni `baseUrl` at. */
const PORT = 43124

/** Fixed bilingual answer in the shape the pinned instruction asks for. */
const ANSWER = `[CN]
## 逐镜头拉片

| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |
| --- | --- | --- | --- | --- | --- |
| 1 | 特写/正面 | 固定 | 女孩转头，暖光打在侧脸 | 钢琴前奏 | 2.5 |
| 2 | 中景/仰视 | 缓慢推进 | 霓虹招牌入画 | 鼓点进入 | 3.0 |

## 总结
**画面风格：** 暖色调，柔和自然光。
**音频风格：** 轻钢琴转电子鼓。
**人物与场景锚点：** 短发女孩，米色风衣。

## 可复用视频生成提示词
一位短发女孩在黄昏街头转头，暖光勾勒侧脸，镜头由特写缓慢推进到中景。

[EN]
## Shot Breakdown

| Shot | Framing/Angle | Movement | Visual Content | Audio | Duration(s) |
| --- | --- | --- | --- | --- | --- |
| 1 | close-up/front | static | girl turns her head | piano intro | 2.5 |

## Summary
**Visual Style:** Warm tone.

## Reusable Video Generation Prompt
A short-haired girl turns her head at dusk.`

/** Cordis plugin name. */
export const name = 'omni-fixture-server'

/**
 * Read a request body to completion as UTF-8 text.
 * @param req - the incoming request.
 * @returns the decoded body.
 */
async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * True when the request carries the `video_url` content block this tool's
 * transport depends on, under a system message holding the pinned instruction.
 * @param body - the raw request body.
 * @returns whether the request matches the expected wire shape.
 */
function carriesVideoBlock(body) {
  try {
    const parsed = JSON.parse(body)
    const system = parsed.messages?.find(message => message.role === 'system')
    if (typeof system?.content !== 'string' || !system.content.startsWith('你是一名专业短视频拉片')) return false
    const user = parsed.messages?.find(message => message.role === 'user')
    return Array.isArray(user?.content)
      && user.content.some(part => part?.type === 'video_url' && typeof part.video_url?.url === 'string')
  } catch {
    return false
  }
}

/**
 * Start the fixture server on 127.0.0.1 and register its shutdown.
 * @param ctx - Cordis context; the effect disposes the server with the fiber.
 */
export async function apply(ctx) {
  const server = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('not found')
      return
    }
    void readBody(req).then((body) => {
      if (!carriesVideoBlock(body)) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('expected a system instruction plus a video_url content block')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ choices: [{ message: { content: ANSWER } }] }))
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(PORT, '127.0.0.1', () => resolve(undefined))
  })
  // The fixture must never hold the process open past protocol shutdown.
  server.unref()
  ctx.effect(() => async () => {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve(undefined))
      // Stop accepting first so a connection cannot arrive after the forced close.
      server.closeAllConnections()
    })
  }, 'omni-fixture-server')
}
