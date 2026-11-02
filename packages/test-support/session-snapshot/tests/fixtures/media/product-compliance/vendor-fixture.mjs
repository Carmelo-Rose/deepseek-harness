/** External vision fixture for the real headless product-inspection composition. */
import { createServer } from 'node:http'

const endpoint = 'https://product-compliance.snapshot.invalid/v1/chat/completions'

/** The final assertion reads the report through its owning service. */
export const inject = ['productCompliance']

/**
 * Bind one private HTTP service and redirect only its exact logical vendor endpoint.
 * @param {import('@deepseek-ai/cordis').Context} ctx - isolated snapshot process context.
 */
export function apply(ctx) {
  let submittedSession
  let submittedReport
  let inspectedFolder = false
  let running
  const productRunning = new Promise(resolve => { running = resolve })
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'productCompliance/report-published') return
    submittedSession = session.id
    submittedReport = event.data.reportId
    if (event.data.items?.some(item => item.state === 'running')) running()
  })
  // The scripted job wait starts after the producer has published its running state.
  ctx.on('agent/pre-step', async ({ agent, step }, next) => {
    if (step === 2 && submittedSession === agent.session.id) await productRunning
    if (step === 4 && submittedSession === agent.session.id) {
      const report = await ctx.productCompliance.report(agent, { reportId: submittedReport })
      const folder = report.products.find(product => product.name === 'MINISO-62609132')
      if (folder?.state !== 'completed' || folder.masterRecord?.code !== '62609132' || folder.masterRecord?.size !== '55-60'
        || folder.masterRecord?.sizeDefaultUnit !== 'cm'
        || JSON.stringify(folder.coverage) !== JSON.stringify([{ part: 'sku', status: 'complete' }, { part: 'detail', status: 'complete' }])
        || folder.findings.length !== 1 || folder.findings[0].ruleId !== 'logo-consistency' || folder.findings[0].status !== 'unchecked') {
        throw new Error('folder inspection must retain submitted coverage, matching dimensions, and only its unverified Logo finding')
      }
      if (report.products.some(product => product.findings.some(finding => finding.ruleId === 'source-coverage' && finding.status === 'unchecked'))) {
        throw new Error('text inside the approved Logo must not create an unchecked source')
      }
      const product = report.products.find(item => item.name === 'A')
      const main = product?.assets.find(asset => asset.relativePath === 'A/主图/2.png')
      const recognized = product?.recognition?.find(item => item.assetId === main?.id)
      if (recognized?.observations.length !== 2 || recognized.observations.some(item => item.scope !== 'product')
        || product.findings.some(finding => ['source-coverage', 'typo', 'logo-consistency'].includes(finding.ruleId))) {
        throw new Error('a classified product image and its approved Logo must not require ownership or OCR review')
      }
      const japanese = product.findings.filter(finding => finding.ruleId === 'japanese')
      if (japanese.length !== 1 || japanese[0].status !== 'issue' || japanese[0].evidence.quote !== 'やわらかい ｿﾌﾄ'
        || !product.findings.some(finding => finding.ruleId === 'other-brand' && finding.status === 'issue' && finding.evidence.quote === 'NIKE')
        || !product.findings.some(finding => finding.ruleId === 'exaggerated-claim' && finding.status === 'issue'
          && finding.evidence.quote === '国家级品质，全网最低')) {
        throw new Error('Chinese style copy must not be Japanese evidence, while visible kana and the other supported issues remain')
      }
      inspectedFolder = true
    }
    return await next()
  })
  ctx.effect(async () => {
    let classification = 0
    let recognition = 0
    let assessment = 0
    const receive = async (request, response) => {
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
        request.resume()
        response.writeHead(404).end('unexpected fixture request')
        return
      }
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const instruction = body.messages[0].content
      let content
      if (instruction.includes('品牌介绍图片分类器')) {
        classification += 1
        content = { classification: 'brand-intro' }
      } else if (instruction.includes('商品素材识别器')) {
        recognition += 1
        const requestText = body.messages[1].content.find(part => part.type === 'text')?.text
        if (requestText?.includes('识别这张160×160像素图片')) {
          content = { text: 'MINI SO U', personPhotos: [], observations: [{
            kind: 'brand', scope: 'uncertain', description: 'MINISO品牌文字', box: { x: 24, y: 36, width: 24, height: 10 },
          }, {
            kind: 'brand', scope: 'shop', description: '左上角红色购物袋形Logo，内有白色文字“MINI SO U”',
            box: { x: 16, y: 5, width: 40, height: 60 },
          }] }
        } else if (requestText?.includes('识别这张1×1像素图片')) {
          content = { text: 'MINISO', observations: [{ kind: 'brand', scope: 'product', description: 'MINISO' },
            { kind: 'person', scope: 'product', description: '戴帽子的模特' }], aiWatermark: { status: 'missing', scope: 'product' } }
        } else throw new Error('fixture received an unexpected recognition image')
      } else if (instruction.includes('公司商品内容检查员')) {
        assessment += 1
        const input = JSON.parse(body.messages[1].content[0].text)
        const assets = input.assets
        if (input.product === 'MINISO-62609132') {
          if (assets.length !== 2 || !assets.some(asset => asset.relativePath === 'MINISO-62609132/主图/SKU1.png' && asset.part === 'sku')
            || !assets.some(asset => asset.relativePath === 'MINISO-62609132/images/参数.txt' && asset.part === 'detail')
            || input.coverage.some(section => ['title', 'main'].includes(section.part))) {
            throw new Error('folder assessment must use the submitted SKU and detail material')
          }
          const sku = assets.find(asset => asset.part === 'sku')
          content = { findings: [{ ruleId: 'logo-consistency', status: 'suspected', scope: 'product',
            assetId: sku.assetId, quote: '图案与标准存在差异', location: sku.relativePath,
            summary: 'SKU Logo需核对', suggestion: '核对Logo标准' }] }
        } else {
          const title = assets.find(asset => asset.part === 'title')
          if (title === undefined) throw new Error('fixture requires a retained title asset')
          const logo = assets.find(asset => asset.relativePath === 'A/主图/2.png')
          const verification = logo?.logoVerification?.find(item => item.referenceId === 'fixture-shopping-bag')
          if (verification?.referenceFile?.attachmentId === undefined
            || !Number.isFinite(verification.box?.width) || verification.box.width <= 0
            || !Number.isFinite(verification.box?.height) || verification.box.height <= 0
            || !['differenceRatio', 'localDifferenceRatio', 'outlineDifferenceRatio'].every(key => Number.isFinite(verification?.[key]))) {
            throw new Error('fixture requires recorded approved Logo comparison evidence')
          }
          const logoQuote = '左上角红色购物袋形Logo，内有白色文字“MINI SO U”'
          const logoBox = { x: 16, y: 5, width: 40, height: 60 }
          content = { findings: [
            { ruleId: 'other-brand', status: 'issue', scope: 'product', assetId: title.assetId, quote: 'MINISO', location: 'L1',
              summary: '自有品牌不应成为他牌问题', suggestion: '保留自有品牌' },
            { ruleId: 'other-brand', status: 'issue', scope: 'product', assetId: title.assetId, quote: 'NIKE', location: 'L2',
              summary: '标题素材出现其他品牌NIKE', suggestion: '删除与本商品无关的其他品牌信息' },
            { ruleId: 'functional-claim', status: 'needs-evidence', scope: 'product', assetId: title.assetId, quote: '「软糯感」面料 TWEED', location: 'L3',
              summary: '功能性宣称缺证明资料', suggestion: '补检测报告' },
            { ruleId: 'exaggerated-claim', status: 'issue', scope: 'product', assetId: title.assetId, quote: '国家级品质，全网最低', location: 'L4',
              summary: '商品宣传含广告极限用语', suggestion: '删除极限用语' },
            { ruleId: 'functional-claim', status: 'needs-evidence', scope: 'product', assetId: title.assetId, quote: '抗菌率99%', location: 'L6',
              summary: '抗菌宣称缺检测依据', suggestion: '补抗菌检测报告' },
            { ruleId: 'japanese', status: 'issue', scope: 'product', assetId: title.assetId, quote: '日系氛围设计', location: 'L10',
              summary: '日系风格文案被误判为日文', suggestion: '核对文字语种' },
            { ruleId: 'typo', status: 'suspected', scope: 'product', assetId: logo.assetId, quote: 'MINI SO U',
              location: 'A/主图/2.png 左上角Logo', summary: 'Logo字母疑似异常待核', suggestion: '核验Logo拼写与标准版本' },
            { ruleId: 'logo-presence-position', status: 'suspected', scope: 'product', assetId: logo.assetId, quote: logoQuote,
              location: 'A/主图/2.png 左上角Logo', box: logoBox, summary: '主图Logo非标准购物袋样式待核', suggestion: '核对批准Logo样本' },
            { ruleId: 'logo-consistency', status: 'suspected', scope: 'product', assetId: logo.assetId, quote: logoQuote,
              location: 'A/主图/2.png 左上角Logo', summary: '主图Logo文字疑似误识待核版本', suggestion: '核对Logo版本及大小',
              logoCheck: { kind: 'standard', referenceId: 'fixture-shopping-bag' } },
          ] }
        }
      } else throw new Error('fixture received an unexpected vision instruction')
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }] }))
    }
    const server = createServer((request, response) => {
      void receive(request, response).catch(() => { response.writeHead(500).end('fixture response failed') })
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('vision fixture did not bind an IP address')
    const original = globalThis.fetch
    const redirect = (input, init) => {
      if (input === endpoint) return original(`http://127.0.0.1:${address.port}/v1/chat/completions`, init)
      return original(input, init)
    }
    globalThis.fetch = redirect
    return async () => {
      if (globalThis.fetch === redirect) globalThis.fetch = original
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
      if (!inspectedFolder) throw new Error('folder report validation did not run')
      if (classification !== 1 || recognition !== 3 || assessment !== 2) {
        throw new Error(`expected one classification, three recognitions and two assessments, received ${classification}/${recognition}/${assessment}`)
      }
    }
  }, 'productComplianceSnapshot.externalVision')
}
