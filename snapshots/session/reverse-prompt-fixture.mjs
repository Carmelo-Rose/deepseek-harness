/** OS-assigned loopback vendor fixture shared by reverse-prompt headless snapshots. */
import { createServer } from 'node:http'

const IMAGE_PROMPT = '一只坐在窗台上的橘猫，逆光轮廓，电影感柔和光线，浅景深'
const VIDEO_ANALYSIS = `[CN]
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

/** Read one vendor request without retaining its media payload. */
async function requestBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Cordis plugin name. */
export const name = 'reverse-prompt-fixture'

/** Start the vendor fixture on an OS-assigned port and publish its URL. */
export function apply(ctx) {
  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.systemPrompt.context({
      name: 'working-directory:current',
      order: agent.ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      required: true,
      interpolate: false,
      text: 'Current working directory: "{{cwd}}".',
    })
  })
  const server = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404)
      response.end('not found')
      return
    }
    void requestBody(request).then(body => {
      const content = body.messages?.find(message => message.role === 'user')?.content
      const hasImage = Array.isArray(content)
        && content.some(part => part?.type === 'image_url' && typeof part.image_url?.url === 'string')
      const hasVideo = Array.isArray(content)
        && content.some(part => part?.type === 'video_url' && typeof part.video_url?.url === 'string')
      if (hasImage === hasVideo) {
        response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
        response.end('expected exactly one image_url or video_url content block')
        return
      }
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ choices: [{ message: { content: hasImage ? IMAGE_PROMPT : VIDEO_ANALYSIS } }] }))
    }).catch(() => {
      if (response.headersSent) return
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('invalid vendor request')
    })
  })
  ctx.effect(async () => {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('Reverse-prompt fixture did not receive an Internet socket address')
    }
    server.unref()
    ctx.reflect.provide('reversePromptFixture', { baseURL: `http://127.0.0.1:${String(address.port)}/v1` })
    return () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve(undefined))
      server.closeAllConnections()
    })
  }, 'reverse-prompt-fixture')
}
