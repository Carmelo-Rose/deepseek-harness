// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'

import { ProductPipelineChip, type ProductPipelineChipProps } from '../src/client/ProductPipelineChip.tsx'
import { ProductPipelineDock, type ProductPipelineDockProps } from '../src/client/ProductPipelineDock.tsx'
import { inject, mountProductPipelineUi } from '../src/client/mount.ts'
import { productSetUserMessage } from '../src/client/prompt.ts'
import { createProductPipelineStore } from '../src/client/store.ts'

type State = {
  active: boolean
}

function propsFor(state: State) {
  return {
    useStore: <T,>(selector: (value: State) => T): T => selector(state),
    actions: {
      setActive: vi.fn((active: boolean) => { state.active = active }),
    },
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('productSetUserMessage', () => {
  it('builds the stable chip prompt', () => {
    expect(productSetUserMessage('123')).toBe('请制作商品套图：123')
  })
})

describe('ProductPipelineChip', () => {
  it('toggles the folder picker', () => {
    const state: State = { active: false }
    const props = propsFor(state)
    render(<ProductPipelineChip {...props as unknown as ProductPipelineChipProps} />)

    fireEvent.click(screen.getByRole('button', { name: '打开商品套图货号选择' }))
    expect(props.actions.setActive).toHaveBeenCalledWith(true)
  })
})

describe('ProductPipelineDock', () => {
  it('filters the candidate list from the search field', async () => {
    const state: State = { active: true }
    const props = propsFor(state)
    render(<ProductPipelineDock {...{
      sessionId: 'session-1',
      ...props,
      listCandidates: vi.fn(async () => [
        { relativePath: '123', hasPublishedOutput: false },
        { relativePath: 'brand/456', hasPublishedOutput: true },
      ]),
      getCachedCandidates: () => [
        { relativePath: '123', hasPublishedOutput: false },
        { relativePath: 'brand/456', hasPublishedOutput: true },
      ],
      inputActions: {
        setDraft: vi.fn(),
        submit: vi.fn(),
        addImages: () => false,
        removeImage: () => undefined,
        pruneImages: () => undefined,
      },
    } as unknown as ProductPipelineDockProps} />)

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选货号' }), { target: { value: 'brand' } })
    expect(screen.queryByRole('button', { name: '选择货号 123' })).toBeNull()
    expect(screen.getByRole('button', { name: '选择货号 brand/456' })).toBeTruthy()
  })

  it('fills the composer draft when a candidate is selected without submitting', async () => {
    const state: State = { active: true }
    const props = propsFor(state)
    const setDraft = vi.fn()
    const submit = vi.fn()
    const candidates = [
      { relativePath: '123', hasPublishedOutput: false },
      { relativePath: 'brand/456', hasPublishedOutput: true },
    ]
    const listCandidates = vi.fn(async () => candidates)

    render(<ProductPipelineDock {...{
      sessionId: 'session-1',
      ...props,
      listCandidates,
      getCachedCandidates: () => null,
      inputActions: { setDraft, submit, addImages: () => false, removeImage: () => undefined, pruneImages: () => undefined },
    } as unknown as ProductPipelineDockProps} />)

    await waitFor(() => { expect(screen.getByRole('button', { name: '选择货号 123' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '选择货号 123' }))
    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123')
    expect(submit).not.toHaveBeenCalled()
    expect(props.actions.setActive).toHaveBeenCalledWith(false)
  })

  it('shows a cached listing immediately without refetching', async () => {
    const state: State = { active: true }
    const props = propsFor(state)
    const listCandidates = vi.fn(async () => {
      throw new Error('should not fetch when cache hits')
    })

    render(<ProductPipelineDock {...{
      sessionId: 'session-1',
      ...props,
      listCandidates,
      getCachedCandidates: () => [{ relativePath: 'cached-sku', hasPublishedOutput: false }],
      inputActions: {
        setDraft: vi.fn(),
        submit: vi.fn(),
        addImages: () => false,
        removeImage: () => undefined,
        pruneImages: () => undefined,
      },
    } as unknown as ProductPipelineDockProps} />)

    expect(screen.getByRole('button', { name: '选择货号 cached-sku' })).toBeTruthy()
    expect(listCandidates).not.toHaveBeenCalled()
  })

  it('refetches when the refresh control is used', async () => {
    const state: State = { active: true }
    const props = propsFor(state)
    const listCandidates = vi.fn(async (force?: boolean) => {
      if (force) return [{ relativePath: 'fresh-sku', hasPublishedOutput: true }]
      return [{ relativePath: 'stale-sku', hasPublishedOutput: false }]
    })

    render(<ProductPipelineDock {...{
      sessionId: 'session-1',
      ...props,
      listCandidates,
      getCachedCandidates: () => [{ relativePath: 'stale-sku', hasPublishedOutput: false }],
      inputActions: {
        setDraft: vi.fn(),
        submit: vi.fn(),
        addImages: () => false,
        removeImage: () => undefined,
        pruneImages: () => undefined,
      },
    } as unknown as ProductPipelineDockProps} />)

    fireEvent.click(screen.getByRole('button', { name: '刷新列表' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '选择货号 fresh-sku' })).toBeTruthy() })
    expect(listCandidates).toHaveBeenCalledWith(true)
  })

  it('stays hidden while the picker is inactive', () => {
    const state: State = { active: false }
    const props = propsFor(state)
    const view = render(<ProductPipelineDock {...{
      sessionId: 'session-1',
      ...props,
      listCandidates: vi.fn(async () => []),
      getCachedCandidates: () => null,
      inputActions: {
        setDraft: vi.fn(),
        submit: vi.fn(),
        addImages: () => false,
        removeImage: () => undefined,
        pruneImages: () => undefined,
      },
    } as unknown as ProductPipelineDockProps} />)

    expect(view.container.childElementCount).toBe(0)
  })

  it('surfaces listCandidates failures', async () => {
    const state: State = { active: true }
    const props = propsFor(state)
    render(<ProductPipelineDock {...{
      sessionId: 'session-1',
      ...props,
      listCandidates: vi.fn(async () => {
        throw new Error('product-pipeline: sourceRoot is not configured')
      }),
      getCachedCandidates: () => null,
      inputActions: {
        setDraft: vi.fn(),
        submit: vi.fn(),
        addImages: () => false,
        removeImage: () => undefined,
        pruneImages: () => undefined,
      },
    } as unknown as ProductPipelineDockProps} />)

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent)
        .toBe('product-pipeline: sourceRoot is not configured')
    })
  })
})

describe('product-pipeline store', () => {
  it('persists only the picker open flag', () => {
    const store = createProductPipelineStore()
    expect(store.spec.persist).toBe('dsh.product-pipeline.mode')
    const instance = store.create('session-1')
    expect(instance.getSnapshot()).toEqual({ active: false })
  })
})

const REMOTE: TypertRemoteContribution = {
  package: '@deepseek-ai/dsh-experimental-product-pipeline',
  descriptors: [],
}

describe('product-pipeline client entry', () => {
  it('declares the expected inject list', () => {
    expect(inject).toEqual(['slots', 'remote', 'sessions'])
  })

  it('registers the chip and picker without a job node', async () => {
    const registers: { name: string; id?: string }[] = []
    const ctx = {
      remote: { $mount: vi.fn(async () => async () => {}) },
      get: vi.fn(),
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: (spec: { name: string; id?: string }, _component: unknown) => {
          registers.push({
            name: spec.name,
            ...(spec.id === undefined ? {} : { id: spec.id }),
          })
          return () => undefined
        },
      },
      conversation: {},
      sessions: {},
    }
    await mountProductPipelineUi(ctx as never, REMOTE)
    expect(ctx.remote.$mount).toHaveBeenCalledWith(REMOTE)
    expect(registers).toEqual([
      { name: 'conversation.input.left', id: 'product-pipeline' },
      { name: 'conversation.input.dock', id: 'product-pipeline' },
    ])
  })

  it('caches listCandidates Remote results across calls', async () => {
    let listing: {
      listCandidates?: (force?: boolean) => Promise<readonly { relativePath: string; hasPublishedOutput: boolean }[]>
      getCachedCandidates?: () => readonly { relativePath: string; hasPublishedOutput: boolean }[] | null
    } | undefined
    const remoteList = vi.fn(async () => ({
      ok: true as const,
      value: {
        ok: true as const,
        value: { candidates: [{ relativePath: 'sku-1', hasPublishedOutput: false }] },
      },
    }))
    const ctx = {
      remote: { $mount: vi.fn(async () => async () => {}) },
      get: vi.fn(() => ({ listCandidates: remoteList })),
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: (spec: {
          name: string
          inject?: (sessionId: string) => typeof listing
        }, _component: unknown) => {
          if (spec.name === 'conversation.input.dock') {
            listing = spec.inject?.('session-1')
          }
          return () => undefined
        },
      },
      conversation: {},
      sessions: {},
    }
    await mountProductPipelineUi(ctx as never, REMOTE)
    await expect(listing?.listCandidates?.()).resolves.toEqual([
      { relativePath: 'sku-1', hasPublishedOutput: false },
    ])
    await expect(listing?.listCandidates?.()).resolves.toEqual([
      { relativePath: 'sku-1', hasPublishedOutput: false },
    ])
    expect(remoteList).toHaveBeenCalledOnce()
    expect(listing?.getCachedCandidates?.()).toEqual([
      { relativePath: 'sku-1', hasPublishedOutput: false },
    ])
    expect(ctx.get).toHaveBeenCalledWith('remote.productPipeline')
  })

  it('throws when listCandidates transport fails', async () => {
    let listing: {
      listCandidates?: (force?: boolean) => Promise<readonly { relativePath: string; hasPublishedOutput: boolean }[]>
    } | undefined
    const ctx = {
      remote: { $mount: vi.fn(async () => async () => {}) },
      get: vi.fn(() => ({
        listCandidates: vi.fn(async () => ({
          ok: false as const,
          error: { message: 'mux down' },
        })),
      })),
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: (spec: {
          name: string
          inject?: (sessionId: string) => typeof listing
        }, _component: unknown) => {
          if (spec.name === 'conversation.input.dock') listing = spec.inject?.('session-1')
          return () => undefined
        },
      },
      conversation: {},
      sessions: {},
    }
    await mountProductPipelineUi(ctx as never, REMOTE)
    await expect(listing?.listCandidates?.()).rejects.toThrow('mux down')
  })

  it('throws when listCandidates returns an application error', async () => {
    let listing: {
      listCandidates?: (force?: boolean) => Promise<readonly { relativePath: string; hasPublishedOutput: boolean }[]>
    } | undefined
    const ctx = {
      remote: { $mount: vi.fn(async () => async () => {}) },
      get: vi.fn(() => ({
        listCandidates: vi.fn(async () => ({
          ok: true as const,
          value: {
            ok: false as const,
            error: { message: 'sourceRoot is not configured' },
          },
        })),
      })),
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: (spec: {
          name: string
          inject?: (sessionId: string) => typeof listing
        }, _component: unknown) => {
          if (spec.name === 'conversation.input.dock') listing = spec.inject?.('session-1')
          return () => undefined
        },
      },
      conversation: {},
      sessions: {},
    }
    await mountProductPipelineUi(ctx as never, REMOTE)
    await expect(listing?.listCandidates?.()).rejects.toThrow('sourceRoot is not configured')
  })

  it('shares an in-flight listCandidates call', async () => {
    let listing: {
      listCandidates?: (force?: boolean) => Promise<readonly { relativePath: string; hasPublishedOutput: boolean }[]>
    } | undefined
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const remoteList = vi.fn(async () => {
      await gate
      return {
        ok: true as const,
        value: {
          ok: true as const,
          value: { candidates: [{ relativePath: 'sku-1', hasPublishedOutput: false }] },
        },
      }
    })
    const ctx = {
      remote: { $mount: vi.fn(async () => async () => {}) },
      get: vi.fn(() => ({ listCandidates: remoteList })),
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: (spec: {
          name: string
          inject?: (sessionId: string) => typeof listing
        }, _component: unknown) => {
          if (spec.name === 'conversation.input.dock') listing = spec.inject?.('session-1')
          return () => undefined
        },
      },
      conversation: {},
      sessions: {},
    }
    await mountProductPipelineUi(ctx as never, REMOTE)
    const first = listing?.listCandidates?.()
    const second = listing?.listCandidates?.()
    release()
    await expect(first).resolves.toEqual([{ relativePath: 'sku-1', hasPublishedOutput: false }])
    await expect(second).resolves.toEqual([{ relativePath: 'sku-1', hasPublishedOutput: false }])
    expect(remoteList).toHaveBeenCalledOnce()
  })

  it('refetches when listCandidates is forced', async () => {
    let listing: {
      listCandidates?: (force?: boolean) => Promise<readonly { relativePath: string; hasPublishedOutput: boolean }[]>
    } | undefined
    const remoteList = vi.fn(async () => ({
      ok: true as const,
      value: {
        ok: true as const,
        value: { candidates: [{ relativePath: 'sku-1', hasPublishedOutput: false }] },
      },
    }))
    const ctx = {
      remote: { $mount: vi.fn(async () => async () => {}) },
      get: vi.fn(() => ({ listCandidates: remoteList })),
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: (spec: {
          name: string
          inject?: (sessionId: string) => typeof listing
        }, _component: unknown) => {
          if (spec.name === 'conversation.input.dock') listing = spec.inject?.('session-1')
          return () => undefined
        },
      },
      conversation: {},
      sessions: {},
    }
    await mountProductPipelineUi(ctx as never, REMOTE)
    await listing?.listCandidates?.()
    expect(remoteList).toHaveBeenCalledOnce()
    await listing?.listCandidates?.(true)
    expect(remoteList).toHaveBeenCalledTimes(2)
  })

  it('withdraws the Remote namespace on dispose', async () => {
    const disposeRemote = vi.fn(async () => {})
    const ctx = {
      remote: { $mount: vi.fn(async () => disposeRemote) },
      get: vi.fn(),
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: () => () => undefined,
      },
      conversation: {},
      sessions: {},
    }
    const dispose = await mountProductPipelineUi(ctx as never, REMOTE)
    await dispose()
    expect(disposeRemote).toHaveBeenCalledOnce()
  })
})
