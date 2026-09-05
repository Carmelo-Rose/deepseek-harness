// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type {
  IWorkspaces, ManagedWorkspaceCandidateId, WorkspaceId, WorkspaceView,
} from '@deepseek-ai/dsh-api-workspace-controller/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { ManagedWorkspaceFlow } from '../src/client/ManagedWorkspaceFlow.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(en, commonEn)
const workspaceId = 'managed-one' as WorkspaceId
const workspace: WorkspaceView = {
  workspaceId,
  path: 'D:\\tenants\\alice\\workspaces\\managed-one',
  title: 'Managed One',
  sessionIds: [],
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
}

function mount(overrides: Partial<IWorkspaces> = {}, busy = false) {
  const onCancel = vi.fn()
  const uiWorkspace = {
    startSession: vi.fn(),
    startScratchSession: vi.fn(),
  }
  // Assertions read the mocks through this object rather than the IWorkspaces
  // face: a bare reference to an interface method is an unbound method.
  const mocks = {
    createManaged: vi.fn(async () => workspace),
    listManagedCandidates: vi.fn(async () => []),
    adoptManaged: vi.fn(async () => workspace),
    ...overrides,
  }
  const workspaces = mocks as unknown as IWorkspaces
  render(<ManagedWorkspaceFlow
    open
    busy={busy}
    onPicked={vi.fn()}
    onCancel={onCancel}
    onError={vi.fn()}
    workspaces={workspaces}
    uiWorkspace={uiWorkspace as never}
    t={t as never}
  />)
  return { workspaces, mocks, uiWorkspace, onCancel }
}

describe('ManagedWorkspaceFlow', () => {
  it('creates a named Workspace and opens a Session in it', async () => {
    const b = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Create blank workspace' }))
    expect(screen.getByRole('textbox', { name: 'Workspace name' }).getAttribute('placeholder')).toBe('For example: Product testing')
    fireEvent.change(screen.getByRole('textbox', { name: 'Workspace name' }), { target: { value: 'Managed One' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => { expect(b.uiWorkspace.startSession).toHaveBeenCalledWith(workspaceId) })
    expect(b.onCancel).toHaveBeenCalled()
    expect(b.mocks.createManaged).toHaveBeenCalledWith({ name: 'Managed One' })
  })

  it('lists provider candidates and adopts only the branded selection', async () => {
    const candidateId = 'candidate-one' as ManagedWorkspaceCandidateId
    const b = mount({
      listManagedCandidates: vi.fn(async () => [{ candidateId, name: 'existing-project' }]),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add existing directory' }))
    await screen.findByText('existing-project')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => { expect(b.mocks.adoptManaged).toHaveBeenCalledWith({ candidateId }) })
  })

  it('explains why created Workspaces are not adoption candidates', async () => {
    const b = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Add existing directory' }))
    await screen.findByText('No directories are available to add.')
    expect(screen.getByText('This list only shows existing first-level folders that have not been added yet. Blank workspaces created here are added automatically and do not appear again.')).toBeTruthy()
    expect(b.mocks.listManagedCandidates).toHaveBeenCalledTimes(1)
  })

  it('starts a scratch Session without a Host path', () => {
    const b = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Continue without a workspace' }))
    expect(b.uiWorkspace.startScratchSession).toHaveBeenCalled()
    expect(b.onCancel).toHaveBeenCalled()
    expect(b.mocks.createManaged).not.toHaveBeenCalled()
    expect(b.mocks.adoptManaged).not.toHaveBeenCalled()
  })

  it('disables every choice while the owner is committing an outcome', () => {
    mount({}, true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create blank workspace' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add existing directory' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Continue without a workspace' }).disabled).toBe(true)
  })

  it('keeps the create page open and displays a managed Host failure', async () => {
    mount({ createManaged: vi.fn(async () => { throw new Error('workspace-name-conflict') }) })
    fireEvent.click(screen.getByRole('button', { name: 'Create blank workspace' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Workspace name' }), { target: { value: 'Taken' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('workspace-name-conflict') })
    expect(screen.getByRole('textbox', { name: 'Workspace name' })).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm' }).disabled).toBe(false)
  })
})
