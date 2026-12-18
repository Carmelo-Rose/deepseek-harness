/** Managed workspace creation, adoption, and scratch-session dialog. */
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { IWorkspaces, ManagedWorkspaceCandidate, ManagedWorkspaceCandidateId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { DirectoryFlowOwnerProps, UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'
import css from './ManagedWorkspaceFlow.module.css'

interface Injected {
  readonly workspaces: IWorkspaces
  /** Navigation: managed create/adopt open a Session directly (no path to adopt). */
  readonly uiWorkspace: UiWorkspace
  readonly t: TranslateNS<'managedWorkspace'>
}

type Page = 'choices' | 'create' | 'adopt'

/**
 * Render one managed add-flow interaction. Official's directory-flow owner is
 * path-only (`onPicked`); managed create/adopt/scratch produce a Session
 * instead, so they navigate through `uiWorkspace` and then `onCancel` to
 * close the flow.
 */
export function ManagedWorkspaceFlow(props: DirectoryFlowOwnerProps & Injected): ReactElement {
  const [page, setPage] = useState<Page>('choices')
  const [name, setName] = useState('')
  const [candidates, setCandidates] = useState<readonly ManagedWorkspaceCandidate[]>([])
  const [selected, setSelected] = useState<ManagedWorkspaceCandidateId | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = props.busy || loading

  useEffect(() => {
    if (!props.open) {
      setPage('choices')
      setName('')
      setCandidates([])
      setSelected(null)
      setError(null)
    }
  }, [props.open])

  const fail = (reason: unknown): void => {
    setLoading(false)
    setError(reason instanceof Error ? reason.message : String(reason))
  }
  const create = (): void => {
    if (name.trim() === '' || busy) return
    setLoading(true)
    setError(null)
    void props.workspaces.createManaged({ name }).then((workspace) => {
      setLoading(false)
      props.uiWorkspace.startSession(workspace.workspaceId)
      props.onCancel()
    }, fail)
  }
  const openCandidates = (): void => {
    setPage('adopt')
    setLoading(true)
    setError(null)
    void props.workspaces.listManagedCandidates().then((value) => {
      setCandidates(value)
      setSelected(value[0]?.candidateId ?? null)
      setLoading(false)
    }, fail)
  }
  const adopt = (): void => {
    if (selected === null || busy) return
    setLoading(true)
    setError(null)
    void props.workspaces.adoptManaged({ candidateId: selected }).then((workspace) => {
      setLoading(false)
      props.uiWorkspace.startSession(workspace.workspaceId)
      props.onCancel()
    }, fail)
  }

  return (
    <Modal
      open={props.open}
      onClose={() => { if (!busy) props.onCancel() }}
      closeLabel={props.t('close')}
      title={props.t('title')}
      footer={page === 'choices' ? undefined : (
        <>
          <Button variant="outline" disabled={busy} onClick={() => { setPage('choices'); setError(null) }}>{props.t('back')}</Button>
          <Button variant="primary" disabled={busy || (page === 'create' ? name.trim() === '' : selected === null)} onClick={page === 'create' ? create : adopt}>{props.t('confirm')}</Button>
        </>
      )}
    >
      {page === 'choices' && <div className={css.choices}>
        <Button variant="outline" disabled={busy} onClick={() => { setPage('create') }}>{props.t('create')}</Button>
        <Button variant="outline" disabled={busy} onClick={openCandidates}>{props.t('adopt')}</Button>
        <Button variant="outline" disabled={busy} onClick={() => { props.uiWorkspace.startScratchSession(); props.onCancel() }}>{props.t('scratch')}</Button>
      </div>}
      {page === 'create' && (
        <Input
          className={css.input}
          aria-label={props.t('name')}
          placeholder={props.t('namePlaceholder')}
          value={name}
          disabled={busy}
          autoFocus
          onChange={(event) => { setName(event.target.value); setError(null) }}
        />
      )}
      {page === 'adopt' && (loading
        ? <div role="status">{props.t('loading')}</div>
        : candidates.length === 0
          ? <div className={css.empty}><p>{props.t('empty')}</p><p>{props.t('emptyHint')}</p></div>
          : <div className={css.candidates} aria-label={props.t('candidates')}>{candidates.map(candidate => <label className={css.candidate} key={candidate.candidateId}><input type="radio" name="managed-candidate" checked={selected === candidate.candidateId} onChange={() => { setSelected(candidate.candidateId) }} />{candidate.name}</label>)}</div>)}
      {error !== null && <div className={css.error} role="alert">{error}</div>}
    </Modal>
  )
}
