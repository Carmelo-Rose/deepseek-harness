/** Append deterministic Image2 checkpoints to the headless Session snapshot. */

export const name = 'image2-session-fixture'

const jobId = 'c6492638-3d6a-4e5b-96ee-2106eb7e334a'
const recorded = new WeakSet()

function image(digit) {
  return {
    attachmentId: `sha256:${digit.repeat(64)}`,
    mediaType: 'image/png',
    bytes: 68,
    width: 1,
    height: 1,
  }
}

const images = [image('a'), image('b'), image('c'), image('d'), image('e'), image('f'), image('0')]

function data(snapshot, primary) {
  const { referenceModels, ...fields } = snapshot
  let referenceFields
  if (referenceModels.some(item => item.model === 'nano-banana-2.1')) {
    referenceFields = { referenceModelsV3: referenceModels }
  } else if (primary === 'gpt-image-2') {
    referenceFields = { referenceModelsV2: referenceModels }
  } else {
    referenceFields = { referenceModels }
  }
  return {
    jobId: primary === 'gpt-image-2' ? 'c6492638-3d6a-4e5b-96ee-2106eb7e334b' : jobId,
    prompt: '灯塔旁的日落海面',
    ...(primary === 'gpt-image-2'
      ? { modelV2: { model: primary, quality: 'standard' } }
      : { model: { model: primary, quality: 'standard' } }),
    includeReferenceModels: true,
    ...(primary === 'gpt-image-2' ? {
      referenceModels: ['gpt-image-2.5', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1'],
    } : {}),
    aspectRatio: '16:9',
    variants: 2,
    snapshot: {
      ...fields,
      ...referenceFields,
    },
  }
}

function terminalReferenceModels(choices) {
  return choices.map((model, index) => model === 'nano-banana-2.1'
    ? { model, status: 'failed', error: 'Reference model quota exhausted', errorSource: 'local' }
    : { model, status: 'succeeded', image: images[index + 2] })
}

export function apply(ctx) {
  ctx.on('agent/request', async ({ agent }, next) => {
    if (agent === undefined || recorded.has(agent.session)) return next()
    recorded.add(agent.session)

    for (const primary of ['gpt-image-2.5', 'gpt-image-2']) {
      const choices = [primary === 'gpt-image-2' ? 'gpt-image-2.5' : 'gpt-image-2',
        'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2.1']
      const base = {
        succeeded: 0,
        failed: 0,
        stopped: false,
        model: primary,
        referenceModels: choices.map(model => ({ model, status: 'generating' })),
      }
      agent.session.append('image2/job-start', data({
        ...base,
        slots: [0, 1].map(index => ({ index, status: 'generating', attempt: 0 })),
      }, primary))
      agent.session.append('image2/job-progress', data({
        ...base,
        succeeded: 1,
        slots: [
          { index: 0, status: 'succeeded', attempt: 1, image: images[0] },
          { index: 1, status: 'generating', attempt: 1 },
        ],
        referenceModels: [
          { model: choices[0], status: 'succeeded', image: images[2] },
          ...choices.slice(1).map(model => ({ model, status: 'generating' })),
        ],
      }, primary))
      agent.session.append('image2/job-end', data({
        ...base,
        succeeded: 2,
        slots: [0, 1].map((index) => ({ index, status: 'succeeded', attempt: 1, image: images[index] })),
        referenceModels: terminalReferenceModels(choices),
      }, primary))
    }
    return next()
  })
}
