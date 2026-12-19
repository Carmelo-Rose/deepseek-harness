/** Managed workspace creation, adoption, and scratch-session dialog. */
import { useCallback, useEffect, useState, type ChangeEvent } from 'react'
import type { ReactElement, ReactNode } from 'react'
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

  const fail = useCallback((reason: unknown): void => {
    setLoading(false)
    setError(reason instanceof Error ? reason.message : String(reason))
  }, [])
  const create = useCallback((): void => {
    if (name.trim() === '' || busy) return
    setLoading(true)
    setError(null)
    void props.workspaces.createManaged({ name }).then((workspace) => {
      setLoading(false)
      props.uiWorkspace.startSession(workspace.workspaceId)
      props.onCancel()
    }, fail)
  }, [name, busy, props.workspaces, props.uiWorkspace, props.onCancel, fail])
  const openCandidates = useCallback((): void => {
    setPage('adopt')
    setLoading(true)
    setError(null)
    void props.workspaces.listManagedCandidates().then((value) => {
      setCandidates(value)
      setSelected(value[0]?.candidateId ?? null)
      setLoading(false)
    }, fail)
  }, [props.workspaces, fail])
  const adopt = useCallback((): void => {
    if (selected === null || busy) return
    setLoading(true)
    setError(null)
    void props.workspaces.adoptManaged({ candidateId: selected }).then((workspace) => {
      setLoading(false)
      props.uiWorkspace.startSession(workspace.workspaceId)
      props.onCancel()
    }, fail)
  }, [selected, busy, props.workspaces, props.uiWorkspace, props.onCancel, fail])
  const back = useCallback((): void => { setPage('choices'); setError(null) }, [])
  const openCreate = useCallback((): void => { setPage('create') }, [])
  const openScratch = useCallback((): void => {
    props.uiWorkspace.startScratchSession()
    props.onCancel()
  }, [props.uiWorkspace, props.onCancel])
  const handleClose = useCallback((): void => { if (!busy) props.onCancel() }, [busy, props.onCancel])
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    setName(event.target.value)
    setError(null)
  }, [])

  let footer: ReactNode
  if (page === 'choices') footer = undefined
  else {
    footer = (
      <>
        <Button variant="outline" disabled={busy} onClick={back}>{props.t('back')}</Button>
        <Button variant="primary" disabled={busy || (page === 'create' ? name.trim() === '' : selected === null)} onClick={page === 'create' ? create : adopt}>{props.t('confirm')}</Button>
      </>
    )
  }
  let adoptContent: ReactNode = null
  if (page === 'adopt') {
    if (loading) adoptContent = <div role="status">{props.t('loading')}</div>
    else if (candidates.length === 0) adoptContent = <div className={css.empty}><p>{props.t('empty')}</p><p>{props.t('emptyHint')}</p></div>
    else adoptContent = <div className={css.candidates} aria-label={props.t('candidates')}>{candidates.map(candidate => <label className={css.candidate} key={candidate.candidateId}><input type="radio" name="managed-candidate" checked={selected === candidate.candidateId} onChange={() => { setSelected(candidate.candidateId) }} />{candidate.name}</label>)}</div>
  }

  return (
    <Modal
      open={props.open}
      onClose={handleClose}
      closeLabel={props.t('close')}
      title={props.t('title')}
      footer={footer}
    >
      {page === 'choices' && <div className={css.choices}>
        <Button variant="outline" disabled={busy} onClick={openCreate}>{props.t('create')}</Button>
        <Button variant="outline" disabled={busy} onClick={openCandidates}>{props.t('adopt')}</Button>
        <Button variant="outline" disabled={busy} onClick={openScratch}>{props.t('scratch')}</Button>
      </div>}
      {page === 'create' && (
        <Input
          className={css.input}
          aria-label={props.t('name')}
          placeholder={props.t('namePlaceholder')}
          value={name}
          disabled={busy}
          autoFocus
          onChange={changeName}
        />
      )}
      {adoptContent}
      {error !== null && <div className={css.error} role="alert">{error}</div>}
    </Modal>
  )
}
