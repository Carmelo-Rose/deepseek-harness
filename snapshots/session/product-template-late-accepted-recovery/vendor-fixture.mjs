/** Deterministic cutout and image-result fixture for late accepted template recovery. */

import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

// The Loader boots this scene from `lib/index.js` under `DSH_EXAMPLE_MODE=lib` and from
// `src/index.ts` otherwise. Importing the same entry keeps the timing sink and storage domains
// in the module the plugin is running, and keeps `src` off plain Node, which cannot strip
// constructor parameter properties.
const pipelineEntry = process.env.DSH_EXAMPLE_MODE === 'lib' ? 'lib/index.js' : 'src/index.ts'
const {
  PRODUCT_DETAIL_MODEL, TemplateReviewLedger, buildModelPrompt, loadProductTemplate,
  nearestAspectRatio, productJobsDomain, productTemplateReviewDomain, setPipelineTimingSink,
} = await import(new URL(`../../../packages/media/product-pipeline/${pipelineEntry}`, import.meta.url).href)

export const inject = ['storageDomain']

const workflowId = 'snapshot-late-task-v1'
const campaignId = 'snapshot-late-task'
const workspaceId = 'snapshot-review-tenant'
const taskId = 'already-accepted-task'
const deadline = 1
const paidLimit = 3
const priorPaidSubmissions = 2

function hash(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function apply(ctx) {
  ctx.effect(async () => {
    let sharp
    let baseURL
    let matte
    let generated
    let remove = () => {}
    let seedDomain
    let campaignKey
    const counts = { cutoutUploads: 0, cutoutCreates: 0, resultQueries: 0, imageDownloads: 0, generateRequests: 0 }
    const server = createServer(async (request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method === 'POST' && url.pathname === '/files/raw') {
        counts.cutoutUploads += 1
        request.resume()
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ file_id: 'source-image' }))
        return
      }
      if (request.method === 'POST' && url.pathname === '/jobs') {
        counts.cutoutCreates += 1
        request.resume()
        response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'cutout-task' }))
        return
      }
      if (request.method === 'GET' && url.pathname === '/jobs/cutout-task') {
        response.writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ status: 'succeeded', artifacts: [{ path: 'fixture-mask.png' }] }))
        return
      }
      if (request.method === 'GET' && url.pathname === '/jobs/cutout-task/artifacts/fixture-mask.png') {
        if (matte === undefined) response.writeHead(503).end('fixture setup is not ready')
        else response.writeHead(200, { 'content-type': 'image/png' }).end(matte)
        return
      }
      if (request.method === 'GET' && url.pathname === '/v1/api/result') {
        counts.resultQueries += 1
        if (url.searchParams.get('id') !== taskId) {
          response.writeHead(400).end('unexpected task id')
          return
        }
        response.writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ status: 'succeeded', url: `${baseURL}/fixture-image.png` }))
        return
      }
      if (request.method === 'GET' && url.pathname === '/fixture-image.png') {
        counts.imageDownloads += 1
        if (generated === undefined) response.writeHead(503).end('fixture setup is not ready')
        else response.writeHead(200, { 'content-type': 'image/png' }).end(generated)
        return
      }
      if (request.method === 'POST' && url.pathname === '/v1/api/generate') {
        counts.generateRequests += 1
        request.resume()
        response.writeHead(500).end('accepted task must resume without another submission')
        return
      }
      response.writeHead(500).end(`unexpected fixture request: ${request.method} ${url.pathname}`)
    })
    const closeServer = async () => {
      try {
        if (server.listening) {
          await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve())
            server.closeAllConnections()
          })
        } else {
          server.closeAllConnections()
        }
      } finally {
        setPipelineTimingSink(undefined)
      }
    }
    setPipelineTimingSink(() => {})
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('Fixture server did not bind an Internet address')
      baseURL = `http://127.0.0.1:${String(address.port)}`
      remove = ctx.reflect.provide('lateAcceptedRecovery', { baseURL })
      const packageRequire = createRequire(new URL('../../../packages/media/product-pipeline/package.json', import.meta.url))
      sharp = packageRequire('sharp')
      const templateRoot = path.resolve('templates', workflowId)
      const sourcePath = path.resolve('source/p1/原图/whole.png')
      const template = await loadProductTemplate(templateRoot)
      const sourceBytes = await readFile(sourcePath)
      const reference = await sharp(sourceBytes).jpeg({ quality: 90 }).toBuffer()
      const request = {
        prompt: buildModelPrompt(template, '01', 0, 790, 1243),
        aspectRatio: nearestAspectRatio(790, 1243),
        variants: 1,
        referenceImages: [`data:image/jpeg;base64,${reference.toString('base64')}`],
        model: PRODUCT_DETAIL_MODEL,
      }
      const context = {
        workflowId,
        manifestHash: hash(await readFile(path.join(templateRoot, 'manifest.json'))),
        sourceHashes: [hash(sourceBytes)],
      }
      seedDomain = await ctx.storageDomain.open(productTemplateReviewDomain)
      const ledger = new TemplateReviewLedger(seedDomain, {
        workflowId, campaignId, paidLimit, priorPaidSubmissions,
      }, workspaceId)
      const seededVendor = {
        generate(_request, options = {}) {
          return {
            result: (async () => {
              await options.onTaskAccepted?.({ taskId, model: PRODUCT_DETAIL_MODEL, slotIndex: 0, deadline })
              throw new Error('snapshot fixture seeded the accepted task before process restart')
            })(),
            cancel() {},
          }
        },
        resume() { throw new Error('seeding must not resume an accepted task') },
      }
      try {
        await ledger.vendor(seededVendor, context).generate(request).result
        throw new Error('expected the seed vendor to stop after recording acceptance')
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'snapshot fixture seeded the accepted task before process restart') throw error
      }
      campaignKey = hash(JSON.stringify([workspaceId, campaignId]))
      const seededCampaign = seedDomain.table('campaigns').get(campaignKey)
      if (seededCampaign === undefined || Object.keys(seededCampaign.samples).length !== 1
        || Object.values(seededCampaign.samples)[0]?.state !== 'accepted') {
        throw new Error('snapshot fixture failed to seed exactly one accepted reservation')
      }
      await seedDomain.close()
      seedDomain = undefined
      const matteSvg = Buffer.from('<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg"><rect width="256" height="256" fill="#000"/><path d="M54 143 C63 88 193 80 202 143 L229 158 C209 179 68 181 28 159 Z" fill="#fff"/></svg>')
      matte = await sharp(matteSvg).png().toBuffer()
      generated = await sharp(Buffer.from(
        '<svg width="790" height="1243" xmlns="http://www.w3.org/2000/svg"><rect width="790" height="1243" fill="#e5e7eb"/><path d="M105 465 C135 320 200 120 395 115 C590 120 655 320 685 465 L750 500 C735 555 640 590 395 595 C150 590 55 555 40 500 Z" fill="#274b65"/><path d="M190 454 C230 310 560 310 600 454" fill="none" stroke="#d8b977" stroke-width="14"/></svg>',
      )).png().toBuffer()
    } catch (error) {
      try {
        await seedDomain?.close()
      } finally {
        try {
          remove()
        } finally {
          await closeServer()
        }
      }
      throw error
    }
    return async () => {
      let reviewDomain
      let jobsDomain
      try {
        if (campaignKey === undefined) throw new Error('late accepted recovery fixture was not initialized')
        reviewDomain = await ctx.storageDomain.open(productTemplateReviewDomain)
        const campaign = reviewDomain.table('campaigns').get(campaignKey)
        if (campaign === undefined || Object.keys(campaign.samples).length !== 1
          || Object.values(campaign.samples)[0]?.state !== 'generated') {
          throw new Error('late accepted recovery changed or failed to settle its single campaign reservation')
        }
        jobsDomain = await ctx.storageDomain.open(productJobsDomain)
        const jobRecords = [...jobsDomain.table('jobs').entries()].map(([, record]) => record)
          .filter(record => record.request.workflowId === workflowId)
        const job = jobRecords[0]
        if (jobRecords.length !== 1 || job?.status !== 'completed' || job.settled?.overall !== 'succeeded'
          || !job.published.some(record => record.branch === 'images' && record.path === 'images/p1_01.jpg')) {
          throw new Error('late accepted recovery did not complete and publish its product-set job')
        }
        const publishedImage = await readFile(path.resolve('.dsh/product-output/p1/images/p1_01.jpg'))
        const publishedMetadata = await sharp(publishedImage).metadata()
        if (publishedMetadata.format !== 'jpeg' || publishedMetadata.width !== 790 || publishedMetadata.height !== 1243) {
          throw new Error('late accepted recovery published an image with unexpected format or dimensions')
        }
        const { data: centerPixel } = await sharp(publishedImage)
          .extract({ left: 395, top: 621, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        if ([229, 231, 235].some((channel, index) => Math.abs((centerPixel[index] ?? 0) - channel) > 6)) {
          throw new Error('late accepted recovery published pixels that do not match the recovered image')
        }
        if (counts.resultQueries !== 1 || counts.imageDownloads !== 1 || counts.generateRequests !== 0
          || counts.cutoutUploads !== 1 || counts.cutoutCreates !== 1) {
          throw new Error(`unexpected late recovery fixture call counts: ${JSON.stringify(counts)}`)
        }
      } finally {
        try {
          await Promise.all([reviewDomain?.close(), jobsDomain?.close()])
        } finally {
          try {
            remove()
          } finally {
            await closeServer()
          }
        }
      }
    }
  }, 'productTemplateLateAcceptedRecovery.fixture')
}
