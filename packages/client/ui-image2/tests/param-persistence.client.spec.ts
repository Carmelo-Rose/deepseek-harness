// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createImage2Store } from '../src/client/stores.ts'
import { image2ParamsStorageKey, readRememberedImage2Params } from '../src/client/param-persistence.ts'

const sessionId = 'param-persistence-session'

afterEach(() => { localStorage.removeItem(image2ParamsStorageKey(sessionId)) })

describe('readRememberedImage2Params', () => {
  it('reads the model, ratio, and count the mode store saved for the session', () => {
    const store = createImage2Store().create(sessionId)
    store.actions.setAspectRatio('4:3')
    store.actions.setVariants(4)
    expect(readRememberedImage2Params(sessionId)).toEqual({
      model: store.getSnapshot().model,
      aspectRatio: '4:3',
      variants: 4,
    })
  })
})
