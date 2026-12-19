/**
 * The product-set configuration panel: one surface holding the product code,
 * the deliverable range, and the detail template, confirmed as a whole.
 *
 * It is a viewport-centered dialog, not a menu: the choices form one document
 * with its own validation, so it declares dialog semantics and leaves the
 * shared `Menu`'s arrow-key and Tab arbitration to the menus that need it.
 * Every value it holds is pending — the chip persists the confirmed selection
 * and nothing else, so dismissing the panel (cancel, Escape, or an outside
 * press) restores the last confirmation.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client/ProductPipelinePanel
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconCloseOutlineRegular,
  IconDownloadOutlineRegular, IconFolderOpenOutlineRegular, IconRefreshOutlineRegular, ImageLightbox, SegmentedControl,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type {
  ProductPipelineBrowseEntry, ProductPipelineCandidate, ProductPipelineRange,
  ProductPipelineUploadCapability, ProductTemplateChoice,
} from '@deepseek-ai/dsh-product-pipeline/types'
import { layoutProductParameters, normalizeProductParameters, PRODUCT_PARAMETER_FIELDS } from '@deepseek-ai/dsh-product-pipeline/parameters'
import type { ProductParameters, ProductParameterHistory, ProductParameterHistoryRequest } from '@deepseek-ai/dsh-product-pipeline/types'
import {
  OriginalWarmup, ProductOriginalLightbox, ProductOriginalThumbnail, useProductOriginalVisibility, type ProductOriginalGallery,
} from './ProductOriginals.tsx'
import { ColorEditor, type ReadColors } from './ProductColors.tsx'
import type { ProductColors } from '@deepseek-ai/dsh-product-pipeline/types'
import { ProductParametersForm, type ProductParametersDraft } from './ProductParametersForm.tsx'
import { ProductUploadForm, type ProductUploadFormProps } from './ProductUploadForm.tsx'
import css from './ProductPipelinePanel.module.css'

/** The three choices the panel edits and the chip confirms as one. */
export interface ProductPipelineSelection {
  colors?: ProductColors | undefined
  /** Facts supplied only for a selected parameter-page template. */
  parameters?: ProductParameters
  /** False omits the page from this run while preserving the saved facts. */
  parameterPageEnabled?: boolean | undefined
  /** Product folder relative to `sourceRoot`, or null before the first pick. */
  relativePath: string | null
  /** Deliverable branch; the internal id never changes with the label. */
  range: ProductPipelineRange
  /** Detail template bundle, or null when none is confirmed. */
  workflowId: string | null
}

/** Deliverable branches offered by the range group, in reading order. */
export const RANGE_IDS: readonly ProductPipelineRange[] = ['main-sku', 'images', 'all']

/** Branches that consume a detail template; independent main/SKU branches never do. */
export const TEMPLATE_RANGES: readonly ProductPipelineRange[] = ['images', 'all']

/** Parent path below a browse root. `null` means the brand list; `''` means the root itself. */
function parentBrowsePath(relativePath: string): string | null {
  if (relativePath === '') return null
  const slash = relativePath.lastIndexOf('/')
  return slash === -1 ? '' : relativePath.slice(0, slash)
}

/** Child path below a browse root, using one `/` between names. */
function childBrowsePath(relativePath: string, name: string): string {
  return relativePath === '' ? name : `${relativePath}/${name}`
}

/** Listing key for the operations browse root. The configured folder keeps these brackets. */
const OPERATIONS_BROWSE_FOLDER = '【商品套图-原图-运营】'

/** Row text for the operations browse root. The listing key stays {@link OPERATIONS_BROWSE_FOLDER}. */
const OPERATIONS_BROWSE_ROW = '商品套图-原图-运营'

/**
 * Visible name of one browse-root row.
 * @param label - last segment of the configured absolute folder, also the `listBrowseRoot` key.
 * @returns the row text. Only the operations root drops its brackets.
 */
function browseRootDisplayName(label: string): string {
  return label === OPERATIONS_BROWSE_FOLDER ? OPERATIONS_BROWSE_ROW : label
}

/** Whether a branch needs a template at all. */
export function rangeNeedsTemplate(range: ProductPipelineRange): boolean {
  return TEMPLATE_RANGES.includes(range)
}

/**
 * Whether one template can serve one branch.
 * @param template - catalog row under test.
 * @param range - branch the panel currently edits.
 * @returns true when the run would accept this pair.
 */
export function templateServesRange(template: ProductTemplateChoice, range: ProductPipelineRange): boolean {
  return template.supportedRanges.includes(range)
}

const TEMPLATE_PREVIEW_ROUTE = 'api/product-pipeline/template-preview?'

/** Lightbox URL for a versioned template preview. Data URLs and other routes stay unchanged. */
function templateDisplaySrc(src: string): string {
  if (!src.startsWith(TEMPLATE_PREVIEW_ROUTE)) return src
  const params = new URLSearchParams(src.slice(TEMPLATE_PREVIEW_ROUTE.length))
  params.delete('thumb')
  params.set('w', '1600')
  return `${TEMPLATE_PREVIEW_ROUTE}${params}`
}

function TemplateCard({ template, range, language, workflowId, saving, groupName, watch, t, onEnlarge, onSelect, uses, usesAggregated }: {
  template: ProductTemplateChoice
  range: ProductPipelineRange
  language: 'zh' | 'en'
  workflowId: string | null
  saving: boolean
  groupName: string
  watch: ReturnType<typeof useProductOriginalVisibility>
  t: TranslateNS<'productPipeline'>
  onEnlarge: (template: ProductTemplateChoice) => void
  onSelect: (workflowId: string) => void
  uses: number | undefined
  usesAggregated: boolean
}): ReactNode {
  const serves = templateServesRange(template, range)
  const frame = useRef<HTMLDivElement | null>(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (!serves) {
      setNear(typeof IntersectionObserver === 'undefined')
      return
    }
    const element = frame.current
    if (element === null || typeof IntersectionObserver === 'undefined') return
    return watch(element, (visible) => { if (visible) setNear(true) })
  }, [serves, watch])
  const name = template.name[language]
  return (
    <div ref={frame} className={css.templateCard}
      data-selected={template.workflowId === workflowId || undefined} data-disabled={!serves || undefined}>
      <button
        type="button"
        className={css.previewButton}
        aria-label={t('template.preview.aria', { name })}
        disabled={!serves || saving}
        onClick={() => { onEnlarge(template) }}
      >
        {serves && near && <img className={css.preview} src={template.preview} alt={name} loading="lazy" decoding="async" />}
      </button>
      <label className={css.templateBody} data-selected={template.workflowId === workflowId || undefined}>
        <input
          className={css.radio}
          type="radio"
          name={`${groupName}-template`}
          checked={template.workflowId === workflowId}
          disabled={!serves || saving}
          onChange={() => { onSelect(template.workflowId) }}
        />
        <span className={css.templateText}>
          <span className={css.templateTitle}>
            <strong className={css.templateName}>{name}</strong>
            {uses !== undefined && (
              <span className={css.templateUses} title={t(usesAggregated ? 'template.uses.total' : 'template.uses.hint', { count: uses })}>
                {t('template.uses', { count: uses })}
              </span>
            )}
          </span>
          {template.provider !== undefined && (
            <span className={css.templateProvider}>{t('template.provider', { name: template.provider })}</span>
          )}
          {!serves && (
            <span className={css.templateReason}>{t('template.disabled', { label: t(`range.${range}`) })}</span>
          )}
        </span>
      </label>
    </div>
  )
}

/** Panel props: the confirmed selection, both catalogs, and the draft guard. */
export interface ProductPipelinePanelProps {
  readColors?: ReadColors | undefined
  /** Confirmed selection the panel opens on; pending edits never come from here. */
  selection: ProductPipelineSelection
  /** Product-code catalog, owned by the chip so it survives reopening. */
  candidates: readonly ProductPipelineCandidate[] | null
  /** Configured brand/business folders shown before their product codes. */
  browseFolders: readonly string[]
  /** Last segments of absolute browse roots, shown after the brand rows. */
  browseRootLabels: readonly string[]
  /**
   * List one directory level of a configured absolute browse root.
   * `label` is the row name. `relativePath` is empty at the root.
   * `force` re-reads the directory instead of the browser cache.
   */
  onListBrowseRoot: (label: string, relativePath: string, force: boolean) => Promise<readonly ProductPipelineBrowseEntry[]>
  candidatesLoading: boolean
  candidatesError: string | null
  onRefreshCandidates: () => void
  /** Load navigation metadata or one folder's codes, with server-side search when indexed. */
  onRequestCandidates: (folder: string | null, query: string) => void
  /** Whether another indexed page is available for the current folder query. */
  hasMoreCandidates: boolean
  /** Load the next indexed page for the current folder query. */
  onLoadMoreCandidates: (folder: string | null, query: string) => Promise<void>
  /**
   * Load the product codes of every given business folder at once, for a search
   * typed in the folder tree. `force` re-walks the drive instead of the cache.
   */
  onListAllCandidates: (folders: readonly string[], force: boolean, query: string) => Promise<readonly ProductPipelineCandidate[]>
  /** Whether a global indexed search has another page. */
  hasMoreAllCandidates: boolean
  /** Load the next global indexed page. */
  onLoadMoreAllCandidates: (query: string) => Promise<readonly ProductPipelineCandidate[]>
  /** Template catalog, owned by the chip for the same reason. */
  templates: readonly ProductTemplateChoice[] | null
  /** Start counts keyed by template id. Null until that read settles. */
  templateUses: ReadonlyMap<string, number> | null
  /** True when each count is the sum across login homes. */
  templateUsesAggregated: boolean
  templatesLoading: boolean
  templatesError: string | null
  /**
   * Ask the owner to load the catalog if it has not asked yet. The panel knows
   * when a template is on screen; the owner is the one that keeps the cache.
   */
  onRequestTemplates: () => void
  /** Re-read the catalog, replacing whatever is cached. */
  onRefreshTemplates: () => void
  /** Live composer draft, read through `useInput` by the chip. */
  draft: string
  /** The exact draft this chip last wrote; equal means the draft is still ours. */
  lastFilled: string | null
  /** Whether this panel was opened for a release example that still needs a product folder. */
  releaseExample?: boolean
  /** Persist the confirmed selection and write the draft. */
  onConfirm: (selection: ProductPipelineSelection) => void | Promise<void>
  /** Read Host-backed revisions within the selected product's brand folder. */
  readParameterHistory: (request: ProductParameterHistoryRequest) => Promise<readonly ProductParameterHistory[]>
  /** Upload controls on Hosts without the shared source drive; null hides them. */
  upload: ProductPipelineUploadCapability | null
  /** Post and commit one upload batch. */
  onUpload: ProductUploadFormProps['onUpload']
  /** Document-relative ZIP route for published sets; null hides the download links. */
  downloadRoute: string | null
  /** Document-relative source-photo route; null keeps the text-only code picker. */
  originalPreviewRoute: string | null
  /**
   * Discard the pending edits and leave the panel.
   * @param restoreFocus - true when the keyboard should return to the chip
   *   entry (cancel, Escape, confirm); false for an outside press, where the
   *   pointer already chose its own target.
   */
  onDismiss: (restoreFocus: boolean) => void
  /** The panel element itself, used as the dismiss root. */
  panelRef: RefObject<HTMLDivElement | null>
  /** The chip that opened the panel: pressing it toggles, it never dismisses. */
  anchorRef: RefObject<HTMLElement | null>
  t: TranslateNS<'productPipeline'>
  /** Local click log. */
  recordUiAction?: UiActionRecorder
}

/**
 * Render the configuration panel.
 * @param props - see {@link ProductPipelinePanelProps}.
 * @returns the centered dialog surface.
 */
export function ProductPipelinePanel({
  selection, candidates, browseFolders, browseRootLabels, onListBrowseRoot, candidatesLoading, candidatesError, onRefreshCandidates,
  onRequestCandidates, hasMoreCandidates, onLoadMoreCandidates, onListAllCandidates, hasMoreAllCandidates,
  onLoadMoreAllCandidates, templates, templateUses, templateUsesAggregated, templatesLoading, templatesError,
  draft, lastFilled, onConfirm, onDismiss, onRequestTemplates, onRefreshTemplates,
  panelRef, anchorRef, t, readColors, readParameterHistory, upload, onUpload, downloadRoute, originalPreviewRoute,
  releaseExample = false, recordUiAction = () => undefined,
}: ProductPipelinePanelProps) {
  const groupName = useId()
  // An upload in flight holds the panel open: dismissing it would hide the
  // batch's progress and failure while it keeps running.
  const [uploadBusy, setUploadBusy] = useState(false)
  const [parameterDraft, setParameterDraft] = useState<ProductParametersDraft | null>(null)
  const [view, setView] = useState<'settings' | 'parameters'>('settings')
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [path, setPath] = useState(selection.relativePath)
  const [range, setRange] = useState(selection.range)
  const [workflowId, setWorkflowId] = useState(selection.workflowId)
  const [menu, setMenu] = useState(false)
  const [editing, setEditing] = useState(false)
  const [colors, setColors] = useState(selection.colors)
  const scope = JSON.stringify([path, range, workflowId])
  const previousScope = useRef(scope)
  useEffect(() => {
    if (scope === previousScope.current) return
    previousScope.current = scope
    setColors(undefined)
    setMenu(false)
    if (!path) setEditing(false)
  }, [scope, path])
  const [query, setQuery] = useState('')
  // Reopen inside the confirmed product's business folder: starting at the
  // brand list would leave that product outside the loaded codes, so the panel
  // would refuse to confirm it until the operator navigated back to it.
  const [initialBrowsePath] = useState<string | null>(() => browseFolders.find(folder =>
    selection.relativePath?.startsWith(`${folder}/`) === true) ?? null)
  const [browsePath, setBrowsePath] = useState<string | null>(initialBrowsePath)
  const [rootBrowse, setRootBrowse] = useState<{ label: string; relativePath: string } | null>(null)
  const [rootEntries, setRootEntries] = useState<readonly ProductPipelineBrowseEntry[] | null>(null)
  const [rootError, setRootError] = useState<string | null>(null)
  const [rootLoading, setRootLoading] = useState(false)
  const [rootTicket, setRootTicket] = useState(0)
  const codeListRef = useRef<HTMLDivElement | null>(null)
  const configRef = useRef<HTMLDivElement | null>(null)
  const watchOriginal = useProductOriginalVisibility(codeListRef, originalPreviewRoute !== null, 160)
  const watchTemplate = useProductOriginalVisibility(configRef, rangeNeedsTemplate(range))
  const [originalRevision, setOriginalRevision] = useState(0)
  const pendingOriginalRefresh = useRef(new Set<string>())
  const [originalWarmup] = useState(() => new OriginalWarmup())
  useEffect(() => () =>{  originalWarmup.stop() }, [originalWarmup])
  const [originalGallery, setOriginalGallery] = useState<ProductOriginalGallery | null>(null)
  const closeOriginalPreview = useCallback(() => { setOriginalGallery(null) }, [])
  // Seeded with the opening folder so the dialog keeps its own initial focus.
  const previousBrowsePath = useRef<string | null>(initialBrowsePath)
  const [replaceOpen, setReplaceOpen] = useState(false)
  // A branch change can strand the stored template; the notice explains the
  // emptied picker instead of leaving the operator guessing.
  const [resetRange, setResetRange] = useState<ProductPipelineRange | null>(null)
  const [enlarged, setEnlarged] = useState<ProductTemplateChoice | null>(null)
  // Shelf folds are view state for this open panel. Dismissing it unmounts the
  // dialog, so the next open starts with every shelf expanded.
  const [foldedShelves, setFoldedShelves] = useState<ReadonlySet<string>>(() => new Set())
  const [betaOpen, setBetaOpen] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [previewRetrying, setPreviewRetrying] = useState(false)
  const previewRetryStarted = useRef(false)
  const [previewIndex, setPreviewIndex] = useState(0)
  const previewSamples = enlarged?.previews ?? []
  const previewCursor = previewSamples.length === 0 ? 0 : Math.min(previewIndex, previewSamples.length - 1)
  const previewFrame = previewSamples[previewCursor]
  const previewMultiple = previewSamples.length > 1
  const previewOpen = enlarged !== null || originalGallery !== null
  const refreshTemplates = useCallback((): void => {
    if (previewFailed) setPreviewRetrying(true)
    onRefreshTemplates()
  }, [previewFailed, onRefreshTemplates])
  const retryRootBrowse = useCallback((): void => { setRootTicket(current => current + 1) }, [])
  const retryAllCandidates = useCallback((): void => { setAllRefresh(current => current + 1) }, [])
  const searchAllCandidates = useCallback((): void => {
    originalWarmup.stop()
    setBrowsePath(null)
  }, [originalWarmup])
  const enlargeTemplate = useCallback((choice: ProductTemplateChoice): void => {
    setEnlarged(choice)
    setPreviewIndex(0)
  }, [])
  const selectTemplate = useCallback((next: string): void => {
    setWorkflowId(next)
    setResetRange(null)
  }, [])
  const closePreview = useCallback((): void => { setEnlarged(null) }, [])
  const openColorEditor = useCallback((): void => {
    setMenu(false)
    setReplaceOpen(false)
    setEditing(true)
  }, [])
  const closeColorEditor = useCallback((): void => { setEditing(false) }, [])
  const saveColorEditor = useCallback((value: ProductColors | undefined): void => {
    setColors(value)
    setEditing(false)
    setView('settings')
  }, [])
  const language = t('template.language') === 'zh' ? 'zh' : 'en'
  const needsTemplate = rangeNeedsTemplate(range)
  useEffect(() => {
    if (!previewRetrying) return
    if (templatesLoading) previewRetryStarted.current = true
    else if (previewRetryStarted.current) {
      previewRetryStarted.current = false
      setPreviewRetrying(false)
      if (templatesError === null) setPreviewFailed(false)
    }
  }, [previewRetrying, templatesLoading, templatesError])
  const chosen = templates?.find(item => item.workflowId === workflowId)
  const parameterPage = needsTemplate ? chosen?.parameterPage : undefined
  const alwaysPresent = parameterPage?.alwaysPresent === true
  const parameterLayout = parameterPage !== undefined && parameterDraft?.relativePath === path
    && parameterDraft.ready && (alwaysPresent || parameterDraft.enabled)
    ? layoutProductParameters(normalizeProductParameters(parameterDraft.parameters),
      parameterPage.width, parameterPage.height, alwaysPresent, parameterPage.layout) : null
  const overflowField = parameterLayout !== null && !parameterLayout.ok ? parameterLayout.field : null
  const activeFolder = browsePath?.includes('/') ? browsePath : null
  const searchNeedle = query.trim().toLowerCase()
  useEffect(() => {
    if (browseFolders.length > 0 && activeFolder === null && searchNeedle !== '') return
    onRequestCandidates(activeFolder, searchNeedle)
  }, [activeFolder, browseFolders.length, onRequestCandidates, searchNeedle])
  // A query typed in the folder tree searches every business folder, not just
  // the names on screen: the codes below a folder are only scanned on demand,
  // so without this a code is findable only from inside its own folder.
  const searchingAll = rootBrowse === null && browseFolders.length > 0 && activeFolder === null && searchNeedle !== ''
  const rootLocation = rootBrowse === null ? null : `${rootBrowse.label}/${rootBrowse.relativePath}`
  const previousRoot = useRef<string | null>(null)
  const openRoot = (label: string, relativePath: string): void => {
    setPath(null)
    setRootBrowse({ label, relativePath })
    // Same update as the location. The load effect clears one commit later,
    // and the focus effect would record this location against the previous
    // directory's rows, then skip the rows that actually belong here.
    setRootEntries(null)
    setRootTicket(0)
    setQuery('')
  }
  useEffect(() => {
    if (rootBrowse === null) return
    let cancelled = false
    setRootLoading(true)
    setRootError(null)
    setRootEntries(null)
    void onListBrowseRoot(rootBrowse.label, rootBrowse.relativePath, rootTicket > 0).then(
      (entries) => {
        if (cancelled) return
        setRootEntries(entries)
        setRootLoading(false)
      },
      (reason: unknown) => {
        if (cancelled) return
        setRootError(reason instanceof Error ? reason.message : String(reason))
        setRootLoading(false)
      },
    )
    return () => { cancelled = true }
  }, [onListBrowseRoot, rootBrowse, rootTicket])
  const [allCandidates, setAllCandidates] = useState<readonly ProductPipelineCandidate[] | null>(null)
  const [allError, setAllError] = useState<string | null>(null)
  const [allLoading, setAllLoading] = useState(false)
  const [allRefresh, setAllRefresh] = useState(0)
  // Which query and refresh generation `allCandidates` answers; null means it is stale.
  const allLoaded = useRef<string | null>(null)
  useEffect(() => {
    const requestKey = `${allRefresh}\0${searchNeedle}`
    if (!searchingAll) {
      allLoaded.current = null
      setAllLoading(false)
      return
    }
    if (allLoaded.current === requestKey) return
    let cancelled = false
    allLoaded.current = null
    setAllLoading(true)
    setAllError(null)
    setAllCandidates(null)
    void onListAllCandidates(browseFolders, allRefresh > 0, searchNeedle).then(
      (next) => {
        if (cancelled) return
        allLoaded.current = requestKey
        setAllCandidates(next)
        setAllLoading(false)
      },
      (reason: unknown) => {
        if (cancelled) return
        setAllError(reason instanceof Error ? reason.message : String(reason))
        setAllLoading(false)
      },
    )
    return () => { cancelled = true }
  }, [allRefresh, browseFolders, onListAllCandidates, searchNeedle, searchingAll])
  const loadMorePending = useRef(false)
  useEffect(() => {
    const list = codeListRef.current
    if (list === null) return
    const requestKey = `${allRefresh}\0${searchNeedle}`
    const loadMore = (): void => {
      if (loadMorePending.current || candidatesLoading || allLoading || !list.clientHeight) return
      if (searchingAll ? allError !== null || allLoaded.current !== requestKey : candidatesError !== null) return
      if (list.scrollHeight - list.scrollTop - list.clientHeight > 72) return
      let pending: Promise<unknown> | undefined
      if (searchingAll) {
        if (hasMoreAllCandidates) {
          pending = onLoadMoreAllCandidates(searchNeedle).then((page) => {
            if (allLoaded.current !== requestKey || !page.length) return
            setAllCandidates((current) => {
              const merged = new Map((current ?? []).map(candidate => [candidate.relativePath, candidate]))
              for (const candidate of page) merged.set(candidate.relativePath, candidate)
              return [...merged.values()]
            })
          })
        } else {
          pending = undefined
        }
      } else {
        pending = hasMoreCandidates ? onLoadMoreCandidates(activeFolder, searchNeedle) : undefined
      }
      if (pending === undefined) return
      loadMorePending.current = true
      void pending.catch((reason: unknown) => {
        if (searchingAll && allLoaded.current === requestKey) setAllError(reason instanceof Error ? reason.message : String(reason))
      }).finally(() => { loadMorePending.current = false })
    }
    list.addEventListener('scroll', loadMore, { passive: true })
    loadMore()
    return () => { list.removeEventListener('scroll', loadMore) }
  }, [activeFolder, allRefresh, allError, candidatesError, allLoading, candidatesLoading, hasMoreAllCandidates, hasMoreCandidates,
    onLoadMoreAllCandidates, onLoadMoreCandidates, searchNeedle, searchingAll, candidates, allCandidates])
  const brands = useMemo(() => [...new Set(browseFolders.map(folder => folder.split('/')[0] ?? ''))], [browseFolders])
  const brandFolder = path !== null && (path.startsWith(`${OPERATIONS_BROWSE_FOLDER}/`)
    || browseFolders.some(folder => path.startsWith(`${folder}/`)))
    ? path.split('/')[0] : undefined
  const canEditParameters = parameterPage !== undefined && path !== null
  const currentParameters = parameterDraft?.relativePath === path ? parameterDraft.parameters : undefined
  const parameterValues = currentParameters === undefined ? [] : PRODUCT_PARAMETER_FIELDS.map(field => currentParameters[field])
  const hasParameterValues = parameterValues.some(value => value.trim() !== '')
  const includesParameters = canEditParameters && (alwaysPresent
    || parameterDraft?.relativePath === path && parameterDraft.enabled && hasParameterValues)

  useEffect(() => {
    if (!canEditParameters) setView('settings')
    else if (overflowField !== null || saveFailed) setView('parameters')
  }, [canEditParameters, overflowField, saveFailed])

  const displayPath = (relativePath: string): string => {
    if (relativePath.startsWith(`${OPERATIONS_BROWSE_FOLDER}/`)) {
      const code = relativePath.slice(OPERATIONS_BROWSE_FOLDER.length + 1)
      if (code !== '' && !code.includes('/')) return code
    }
    const folder = browseFolders.find(entry => relativePath.startsWith(`${entry}/`))
    return folder === undefined ? relativePath : relativePath.slice(folder.length + 1)
  }

  // The template is never swapped for another one: a branch the stored
  // template cannot serve clears it and says so, which is the one behavior a
  // silent substitution would otherwise hide. `main-sku` needs no template at
  // all, so switching there keeps the stored one for the way back.
  useEffect(() => {
    if (!needsTemplate || workflowId === null || templates === null) return
    const stored = templates.find(item => item.workflowId === workflowId)
    if (stored !== undefined && templateServesRange(stored, range)) return
    setWorkflowId(null)
    setResetRange(range)
  }, [needsTemplate, range, templates, workflowId])

  // The template catalog is read only once a branch that needs one is on
  // screen — the pending range decides that, not the confirmed one.
  useEffect(() => {
    if (needsTemplate) onRequestTemplates()
  }, [needsTemplate, onRequestTemplates])

  // The panel is a dialog: take the keyboard on open, and treat Escape as a
  // dismissal. The enlarged preview owns Escape while it is showing — its own
  // handler closes the lightbox, and the panel stays where it was.
  useEffect(() => {
    panelRef.current?.focus()
  }, [panelRef])

  useEffect(() => {
    const moved = previousBrowsePath.current !== browsePath
    previousBrowsePath.current = browsePath
    if (browseFolders.length === 0 || !moved || rootBrowse !== null) return
    const list = codeListRef.current
    const first = list?.querySelector<HTMLButtonElement | HTMLInputElement>('button, input')
    if (first === null || first === undefined) list?.focus()
    else first.focus()
  }, [browseFolders.length, browsePath, rootBrowse])
  useEffect(() => {
    if (rootLocation !== null) {
      if (rootEntries === null || previousRoot.current === rootLocation) return
      previousRoot.current = rootLocation
    } else {
      if (previousRoot.current === null) return
      previousRoot.current = null
    }
    const list = codeListRef.current
    const first = list?.querySelector<HTMLButtonElement | HTMLInputElement>('button, input')
    if (first === null || first === undefined) list?.focus()
    else first.focus()
  }, [rootEntries, rootLocation])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || previewOpen || saving || uploadBusy) return
      if (menu) { setMenu(false); return }
      if (editing) { setEditing(false); return }
      if (replaceOpen) {
        setReplaceOpen(false)
        return
      }
      onDismiss(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [onDismiss, previewOpen, replaceOpen, saving, uploadBusy, menu, editing])

  // An outside press dismisses, and a preview opened on top of the panel is
  // not "outside": while the lightbox is up the guard steps aside so clicking
  // the enlarged image does not tear the panel down behind it. The chip counts
  // as inside too — pressing it toggles the panel rather than dismissing it.
  useDismissOnOutsidePointer(panelRef, !previewOpen && !saving && !uploadBusy,
    () => { onDismiss(false) }, anchorRef)

  const filtered = useMemo(() => {
    if (candidates === null) return null
    const scoped = activeFolder === null ? candidates
      : candidates.filter(candidate => candidate.relativePath.startsWith(`${activeFolder}/`))
    const needle = query.trim().toLowerCase()
    if (needle === '') return scoped
    return scoped.filter(candidate => (activeFolder === null
      ? candidate.relativePath
      : candidate.relativePath.slice(activeFolder.length + 1)).toLowerCase().includes(needle))
  }, [activeFolder, candidates, query])

  // What still blocks the primary action, named rather than merely disabled.
  const missing = ((): string | null => {
    // A code picked from a search result lives in the searched list, not in
    // the open folder's catalog; either one proves the code exists.
    const operationsCode = path?.startsWith(`${OPERATIONS_BROWSE_FOLDER}/`) === true
      ? path.slice(OPERATIONS_BROWSE_FOLDER.length + 1) : ''
    const operationsSelected = operationsCode !== '' && !operationsCode.includes('/')
    const codeMissing = path === null
      || !(selection.relativePath === path || operationsSelected
        || candidates?.some(candidate => candidate.relativePath === path) === true
        || allCandidates?.some(candidate => candidate.relativePath === path) === true)
    const templateMissing = needsTemplate && (chosen === undefined || !templateServesRange(chosen, range))
    if (codeMissing && templateMissing) return t('panel.missing.both')
    if (codeMissing) return t('panel.missing.code')
    if (templateMissing) return t('panel.missing.template')
    if (parameterPage !== undefined && (parameterDraft?.relativePath !== path || !parameterDraft.ready)) return t('parameters.pending')
    if (overflowField !== null) return t('parameters.overflow', { field: t(`parameters.field.${overflowField}`) })
    if (saving) return t('parameters.saving')
    if (needsTemplate && templatesLoading) return t('template.loading')
    return null
  })()

  useEffect(() => {
    setReplaceOpen(false)
  }, [path, range, workflowId, draft, templates, templatesLoading])

  const handleUploaded = useCallback((relativePath: string): void => {
    // The merged search list predates this product.
    allLoaded.current = null
    setAllCandidates(null)
    pendingOriginalRefresh.current = new Set([relativePath])
    setOriginalRevision(current => current + 1)
    onRefreshCandidates()
    setPath(relativePath)
  }, [onRefreshCandidates])
  const editParameters = useCallback((): void => { setView('parameters') }, [])
  const backToSettings = useCallback((): void => { setView('settings') }, [])
  const cancelReplace = useCallback((): void => { setReplaceOpen(false) }, [])
  const cancelDismiss = useCallback((): void => { onDismiss(true) }, [onDismiss])
  const commit = useCallback((): void => {
    if (missing !== null) return
    const selection: ProductPipelineSelection = { relativePath: path, range, workflowId, colors,
      ...(parameterPage === undefined || parameterDraft === null ? {} : {
        parameters: normalizeProductParameters(parameterDraft.parameters),
        parameterPageEnabled: alwaysPresent || parameterDraft.enabled,
      }),
    }
    if (selection.parameters === undefined) {
      void onConfirm(selection)
      return
    }
    setSaving(true)
    setSaveFailed(false)
    void Promise.resolve().then(() => onConfirm(selection)).catch(() => {
      setSaveFailed(true)
    }).finally(() => { setSaving(false) })
  }, [missing, path, range, workflowId, colors, parameterPage, parameterDraft, alwaysPresent, onConfirm])

  const fill = useCallback((): void => {
    if (missing !== null) return
    // The composer is ours to overwrite only while it is empty or still holds
    // exactly what this chip wrote. Anything else is the operator's text, and
    // replacing it is their decision to make explicitly — never inferred from
    // comparing strings they typed.
    if (draft !== '' && draft !== lastFilled) {
      setReplaceOpen(true)
      return
    }
    commit()
  }, [missing, draft, lastFilled, commit])

  /** One selectable product code; `fullPath` keeps its folders, for lists that span several. */
  const candidateRow = (
    { relativePath, hasPublishedOutput }: ProductPipelineCandidate,
    fullPath: boolean,
    warmOnReturn = false,
  ): ReactNode => {
    const code = fullPath ? relativePath : displayPath(relativePath)
    const radioId = `${groupName}-code-${encodeURIComponent(relativePath)}`
    const statusId = `${radioId}-status`
    const labelId = `${radioId}-label`
    return (
      <div key={relativePath} className={css.codeRow} data-selected={relativePath === path || undefined}
        data-originals={editing || originalPreviewRoute !== null || undefined}>
        <input
          id={radioId}
          aria-labelledby={labelId}
          aria-describedby={statusId}
          className={css.radio}
          type="radio"
          name={`${groupName}-code`}
          disabled={saving}
          checked={relativePath === path}
          onChange={() => { setPath(relativePath) }}
        />
        {originalPreviewRoute !== null && <ProductOriginalThumbnail
          key={`${originalPreviewRoute}:${originalRevision}`}
          route={originalPreviewRoute} relativePath={relativePath} code={code} watch={watchOriginal}
          disabled={saving || uploadBusy} pendingRefresh={pendingOriginalRefresh} warmup={originalWarmup}
          warmOnReturn={warmOnReturn} onOpen={setOriginalGallery} t={t}
        />}
        <span className={css.codeText}>
          <label id={labelId} htmlFor={radioId} className={css.codePath}>{code}</label>
          <span className={css.status}>
            <span id={statusId} className={css.statusLabel}>
              <span className={css.statusDot} data-state={hasPublishedOutput ? 'output' : 'pending'} />
              {hasPublishedOutput ? t('picker.status.output') : t('picker.status.pending')}
            </span>
            {hasPublishedOutput && downloadRoute !== null && (
              <a
                className={css.download}
                href={`${downloadRoute}?${new URLSearchParams({ relativePath }).toString()}`}
                download
                aria-label={t('picker.download.aria', { code: displayPath(relativePath) })}
                onClick={() => { recordUiAction('product-pipeline', 'download') }}
              >
                <IconDownloadOutlineRegular size={14} />
                {t('picker.download')}
              </a>
            )}
          </span>
        </span>
      </div>
    )
  }

  let rootTitle: string | undefined
  if (rootBrowse === null) rootTitle = undefined
  else if (rootBrowse.relativePath === '') rootTitle = browseRootDisplayName(rootBrowse.label)
  else rootTitle = rootBrowse.relativePath.split('/').at(-1)
  const selectingOperations = rootBrowse?.label === OPERATIONS_BROWSE_FOLDER && rootBrowse.relativePath === ''
  const codeRows = ((): ReactNode => {
    if (rootBrowse !== null) {
      if (rootError !== null) {
        return (
          <div className={css.failure} role="alert">
            <p className={css.note}>{t('picker.directory.failed', { reason: rootError })}</p>
            <Button size="sm" variant="outline" onClick={retryRootBrowse}>{t('picker.retry')}</Button>
          </div>
        )
      }
      if (rootEntries === null) return <p className={css.note}>{t('picker.directory.loading')}</p>
      const needle = query.trim().toLowerCase()
      const visible = needle === '' ? rootEntries : rootEntries.filter(entry => entry.name.toLowerCase().includes(needle))
      if (visible.length === 0) {
        return <p className={css.note}>{needle === ''
          ? t('picker.directory.empty')
          : t('picker.directory.noMatch', { query: query.trim() })}</p>
      }
      return visible.map((entry) => {
        // The operations product layer uses the same row as a brand product code.
        if (entry.kind === 'directory' && selectingOperations) {
          return candidateRow({
            relativePath: `${OPERATIONS_BROWSE_FOLDER}/${entry.name}`,
            hasPublishedOutput: entry.hasPublishedOutput === true,
          }, false)
        }
        if (entry.kind === 'directory') {
          return (
            <button key={`dir:${entry.name}`} type="button" className={css.folderRow} onClick={() => {
              openRoot(rootBrowse.label, childBrowsePath(rootBrowse.relativePath, entry.name))
            }}>
              <IconFolderOpenOutlineRegular size={16} />
              <span className={css.folderName}>{entry.name}</span>
              <IconChevronRightOutlineRegular size={14} />
            </button>
          )
        }
        return (
          <div key={`file:${entry.name}`} className={css.fileRow}>
            <span className={css.folderName}>{entry.name}</span>
          </div>
        )
      })
    }
    if (candidatesError !== null && (browseFolders.length === 0 || activeFolder !== null)) {
      return (
        <div className={css.failure} role="alert">
          <p className={css.note}>{t('picker.failed', { reason: candidatesError })}</p>
          <Button size="sm" variant="outline" onClick={onRefreshCandidates}>{t('picker.retry')}</Button>
        </div>
      )
    }
    if (browseFolders.length > 0 && activeFolder === null) {
      const folders = browsePath === null
        ? [
          ...brands.map(name => ({ name, path: name, root: false })),
          ...browseRootLabels.map(label => ({ name: browseRootDisplayName(label), path: label, root: true })),
        ]
        : browseFolders.filter(folder => folder.startsWith(`${browsePath}/`))
          .map(folder => ({ name: folder.slice(browsePath.length + 1), path: folder, root: false }))
      const needle = query.trim().toLowerCase()
      const visible = needle === '' ? folders : folders.filter(folder => folder.name.toLowerCase().includes(needle))
      const folderRows = visible.map(folder => (
        <button key={folder.path} type="button" className={css.folderRow} onClick={() => {
          if (folder.root) {
            openRoot(folder.path, '')
            return
          }
          if (path !== null && !path.startsWith(`${folder.path.split('/')[0]}/`)) setPath(null)
          if (originalPreviewRoute && browseFolders.includes(folder.path)) originalWarmup.start(originalPreviewRoute, folder.path)
          setBrowsePath(folder.path)
          setQuery('')
        }}>
          <IconFolderOpenOutlineRegular size={16} />
          <span className={css.folderName}>{folder.name}</span>
          <IconChevronRightOutlineRegular size={14} />
        </button>
      ))
      if (!searchingAll) {
        if (visible.length === 0) return <p className={css.note}>{t('picker.noFolderMatch', { query: query.trim() })}</p>
        return folderRows
      }
      // Matching folders stay on top; the codes found in every folder follow.
      const hits = allCandidates === null ? null
        : allCandidates.filter(candidate => displayPath(candidate.relativePath).toLowerCase().includes(searchNeedle))
      let searchRows: ReactNode
      if (allError !== null) {
        searchRows = (
          <div className={css.failure} role="alert">
            <p className={css.note}>{t('picker.failed', { reason: allError })}</p>
            <Button size="sm" variant="outline" onClick={retryAllCandidates}>{t('picker.retry')}</Button>
          </div>
        )
      } else if (hits === null) {
        searchRows = <p className={css.note}>{t('picker.searchAll.loading')}</p>
      } else if (hits.length > 0) {
        searchRows = <div role="radiogroup" aria-label={t('picker.aria')}>{hits.map(candidate => candidateRow(candidate, true))}</div>
      } else if (visible.length === 0) {
        searchRows = <p className={css.note}>{t('picker.noMatch', { query: query.trim() })}</p>
      } else {
        searchRows = null
      }
      return <>
        {folderRows}
        {searchRows}
        {hits !== null && (allLoading || (candidatesLoading && hasMoreAllCandidates))
          && <p className={css.note} role="status">{t('picker.searchAll.loading')}</p>}
      </>
    }
    if (candidates === null) return <p className={css.note}>{t('picker.loading')}</p>
    const scopedCount = activeFolder === null ? candidates.length
      : candidates.filter(candidate => candidate.relativePath.startsWith(`${activeFolder}/`)).length
    if (scopedCount === 0 && query.trim() === '') return <p className={css.note}>{t('picker.empty')}</p>
    if (filtered !== null && filtered.length === 0) {
      // Inside one business folder a miss may only mean the code lives in
      // another; going back up with the query kept turns it into a global search.
      return browseFolders.length > 0 && activeFolder !== null ? (
        <div className={css.failure}>
          <p className={css.note}>{t('picker.noMatch', { query: query.trim() })}</p>
          <Button size="sm" variant="outline" onClick={searchAllCandidates}>{t('picker.searchAll.action')}</Button>
        </div>
      ) : <p className={css.note}>{t('picker.noMatch', { query: query.trim() })}</p>
    }
    return <>
      {(filtered ?? []).map((candidate, position) => candidateRow(candidate, activeFolder === null,
        activeFolder !== null && searchNeedle === '' && position < 10))}
      {candidatesLoading && hasMoreCandidates && <p className={css.note} role="status">{t('picker.loading')}</p>}
    </>
  })()

  const templateRows = ((): ReactNode => {
    if (templatesError !== null) {
      return (
        <div className={css.failure} role="alert">
          <p className={css.note}>{t('template.failed', { reason: templatesError })}</p>
          <Button size="sm" variant="outline" onClick={refreshTemplates}>{t('template.retry')}</Button>
        </div>
      )
    }
    if (templates === null) return <p className={css.note}>{t('template.loading')}</p>
    if (templates.length === 0) return <p className={css.note}>{t('template.empty')}</p>
    const card = (template: ProductTemplateChoice): ReactNode => (
      <TemplateCard
        key={template.workflowId}
        template={template}
        range={range}
        language={language}
        workflowId={workflowId}
        saving={saving}
        groupName={groupName}
        watch={watchTemplate}
        t={t}
        uses={templateUses?.get(template.workflowId)}
        usesAggregated={templateUsesAggregated}
        onEnlarge={enlargeTemplate}
        onSelect={selectTemplate}
      />
    )
    const grouped = (choices: readonly ProductTemplateChoice[], section: 'stable' | 'beta'): ReactNode[] => {
      const groups: { key: string; heading: string; templates: ProductTemplateChoice[] }[] = []
      for (const template of choices) {
        const key = `${template.brand.id}|${template.category.id}`
        const current = groups[groups.length - 1]
        if (current === undefined || current.key !== key) {
          // An operator-renamed shelf is Chinese-only; English keeps the composed brand-and-category heading.
          const heading = language === 'zh' && template.shelfName !== undefined
            ? template.shelfName.zh
            : t('template.group', { brand: template.brand[language], category: template.category[language] })
          groups.push({ key, heading, templates: [template] })
        } else current.templates.push(template)
      }
      return groups.flatMap((group) => {
        const stateKey = `${section}|${group.key}`
        const folded = foldedShelves.has(stateKey)
        const headingButton = (
          <button
            type="button"
            key={`shelf-${stateKey}`}
            className={css.shelf}
            aria-expanded={!folded}
            aria-label={t('template.shelf.aria', { heading: group.heading, count: group.templates.length })}
            onClick={() => {
              setFoldedShelves((current) => {
                const next = new Set(current)
                if (next.has(stateKey)) next.delete(stateKey)
                else next.add(stateKey)
                return next
              })
            }}
          >
            <span>{group.heading}</span>
            <span className={css.shelfMark} data-folded={folded ? 'true' : 'false'}>
              <span className={css.shelfCount}>{t('template.shelf.count', { count: group.templates.length })}</span>
              <IconChevronDownOutlineRegular className={css.shelfChevron} size={12} />
            </span>
          </button>
        )
        return folded ? [headingButton] : [headingButton, ...group.templates.map(card)]
      })
    }
    const stable = templates.filter(template => template.release === 'stable')
    const beta = templates.filter(template => template.release !== 'stable')
    const betaExpanded = betaOpen || beta.some(template => template.workflowId === workflowId)
    return <>
      {grouped(stable, 'stable')}
      {beta.length > 0 && <details className={css.betaSection} open={betaExpanded}>
        <summary className={css.betaSummary} onClick={(event) => {
          event.preventDefault()
          setBetaOpen(open => !open)
        }}>{t('template.beta', { count: beta.length })}</summary>
        {betaExpanded && <div className={css.betaGrid}>{grouped(beta, 'beta')}</div>}
      </details>}
    </>
  })()

  let refreshDisabled: boolean
  if (rootBrowse !== null) refreshDisabled = rootLoading
  else if (searchingAll) refreshDisabled = allLoading
  else refreshDisabled = candidatesLoading
  let parameterTabKey: 'panel.missing.code' | 'parameters.template.required'
  if (path === null) parameterTabKey = 'panel.missing.code'
  else parameterTabKey = 'parameters.template.required'
  let templateShelfContent: ReactNode = templateRows
  if (needsTemplate && previewRetrying) templateShelfContent = <p className={css.note}>{t('template.loading')}</p>
  let parameterSummary: string | undefined
  if (canEditParameters) {
    if (parameterDraft?.relativePath !== path || !parameterDraft.ready) parameterSummary = t('parameters.pending')
    else if (!includesParameters) parameterSummary = t('parameters.excluded')
    else if (hasParameterValues) parameterSummary = parameterValues.filter(value => value.trim() !== '').join(' · ')
    else if (alwaysPresent) parameterSummary = t('parameters.included.empty')
    else parameterSummary = t('parameters.excluded')
  }
  let footerStatus: ReactNode
  if (missing !== null) {
    footerStatus = <span className={css.missing} role="status">{missing}</span>
  } else {
    footerStatus = (
      <span className={css.summary} role="status">
        <span>{[path === null ? null : displayPath(path), t(`range.${range}`), needsTemplate && chosen !== undefined ? chosen.name[language] : null]
          .filter((part): part is string => part !== null)
          .join(' · ')}</span>
        {canEditParameters && <span className={css.sectionTitle}>{t(includesParameters ? 'parameters.included' : 'parameters.excluded')}</span>}
      </span>
    )
  }

  return (
    <div
      ref={panelRef}
      className={css.panel}
      role="dialog"
      aria-label={t('panel.aria')}
      tabIndex={-1}
      onErrorCapture={(event) => {
        if (editing || !(event.target instanceof HTMLImageElement)) return
        setEnlarged(null)
        setPreviewFailed(true)
      }}
    >
      <div className={css.head}>
        <strong className={css.title}>{t('panel.title')}</strong>
        {readColors && !editing && <div className={css.more} onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false)
        }}>
          <button type="button" className={css.iconButton} aria-label={t('color.more')}
            aria-expanded={menu} disabled={saving || uploadBusy} onClick={() => { setMenu(!menu) }}>⋯</button>
          {menu && <div className={css.moreMenu}>
            <Button variant="ghost" size="sm" disabled={!path || (needsTemplate && !chosen)}
              onClick={openColorEditor}>{t('color.title')}</Button>
          </div>}
        </div>}
        <button
          type="button"
          className={css.iconButton}
          aria-label={t('panel.close')}
          disabled={saving || uploadBusy}
          onClick={() => { onDismiss(true) }}
        >
          <IconCloseOutlineRegular size={14} />
        </button>
      </div>
      <div className={css.body} data-originals={editing || originalPreviewRoute !== null || undefined}>
        <section className={`${css.section} ${css.codePane}`}>
          <div className={css.sectionHead}>
            <span className={css.browseHeading}>
              {(rootBrowse !== null || (browseFolders.length > 0 && browsePath !== null)) && (
                <button type="button" className={css.iconButton} aria-label={t('picker.back')} onClick={() => {
                  if (rootBrowse !== null) {
                    const parent = parentBrowsePath(rootBrowse.relativePath)
                    setQuery('')
                    setRootEntries(null)
                    if (parent === null) setRootBrowse(null)
                    else {
                      setRootBrowse({ label: rootBrowse.label, relativePath: parent })
                      setRootTicket(0)
                    }
                    return
                  }
                  originalWarmup.stop()
                  setBrowsePath(browsePath !== null && browsePath.includes('/') ? browsePath.split('/')[0] ?? null : null)
                  setQuery('')
                }}>
                  <IconChevronLeftOutlineRegular size={14} />
                </button>
              )}
              <span className={css.sectionTitle}>{rootTitle ?? browsePath?.split('/').at(-1) ?? t('panel.section.code')}</span>
            </span>
            <span className={css.searchRow}>
              <input
                className={css.search}
                type="search"
                value={query}
                placeholder={t('picker.search.placeholder')}
                aria-label={t('picker.search.aria')}
                autoComplete="off"
                onChange={(event) => { originalWarmup.stop(); setQuery(event.target.value) }}
              />
              <button
                type="button"
                className={css.iconButton}
                aria-label={t(rootBrowse !== null ? 'picker.directory.refresh' : 'picker.refresh')}
                disabled={refreshDisabled}
                onClick={() => {
                  let paths: readonly string[] | undefined
                  if (selectingOperations) {
                    paths = rootEntries?.filter(entry => entry.kind === 'directory').map(entry => `${OPERATIONS_BROWSE_FOLDER}/${entry.name}`)
                  } else {
                    paths = (searchingAll ? allCandidates : filtered)?.map(candidate => candidate.relativePath)
                  }
                  originalWarmup.stop()
                  pendingOriginalRefresh.current = new Set(paths)
                  setOriginalRevision(current => current + 1)
                  if (rootBrowse !== null) setRootTicket(current => current + 1)
                  else if (searchingAll) setAllRefresh(current => current + 1)
                  else onRefreshCandidates()
                }}
              >
                <IconRefreshOutlineRegular />
              </button>
            </span>
          </div>
          {releaseExample && <p className={css.note} role="status">{t('panel.release.example.hint')}</p>}
          <div ref={codeListRef} className={css.codeList} tabIndex={-1}
            role={!selectingOperations && (rootBrowse !== null || (browseFolders.length > 0 && activeFolder === null))
              ? 'navigation' : 'radiogroup'}
            aria-label={t(!selectingOperations && (rootBrowse !== null || (browseFolders.length > 0 && activeFolder === null))
              ? 'picker.folders.aria' : 'picker.aria')}>
            {upload !== null && activeFolder === upload.folder && (
              <ProductUploadForm
                capability={upload}
                onUpload={onUpload}
                onUploaded={handleUploaded}
                onBusyChange={setUploadBusy}
                disabled={saving}
                t={t}
              />
            )}
            {codeRows}
          </div>
        </section>
        {editing && readColors && path && <ColorEditor key={scope} read={readColors} t={t} path={path}
          template={needsTemplate ? chosen : undefined} range={range} initial={scope === previousScope.current ? colors : undefined}
          close={closeColorEditor} save={saveColorEditor} />}
        <div className={css.configPane} hidden={editing}>
          <div className={css.configurationTabs}>
            <SegmentedControl id={`${groupName}-view`} value={view} onChange={setView} disabled={saving}
              label={t('panel.views')} options={[
                { value: 'settings', label: t('panel.settings') },
                { value: 'parameters', label: t(alwaysPresent ? 'parameters.title' : 'parameters.optional'), disabled: !canEditParameters,
                  ...(!canEditParameters ? { title: t(parameterTabKey) } : {}) },
              ]} />
          </div>
          <div ref={configRef} className={css.cfgPane}>
            <div id={`${groupName}-view-settings-panel`} role="tabpanel" aria-labelledby={`${groupName}-view-settings`}
              className={css.configurationSections} hidden={view !== 'settings'}>
              <section className={css.section}>
                <div className={css.sectionHead}>
                  <span className={css.sectionTitle}>{t('panel.section.range')}</span>
                </div>
                <div className={css.ranges} role="radiogroup" aria-label={t('range.aria')}>
                  {RANGE_IDS.map(id => (
                    <label key={id} className={css.rangeCard} data-selected={id === range || undefined}>
                      <input
                        className={css.radio}
                        type="radio"
                        name={`${groupName}-range`}
                        disabled={saving}
                        checked={id === range}
                        onChange={() => { setRange(id) }}
                      />
                      <span className={css.rangeText}>
                        <strong className={css.rangeName}>{t(`range.${id}`)}</strong>
                        <span className={css.rangeHint}>{t(`range.${id}.hint`)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </section>
              <section className={css.section}>
                <div className={css.sectionHead}>
                  <span className={css.sectionTitle}>{t('panel.section.template')}</span>
                  {needsTemplate && (
                    <button
                      type="button"
                      className={css.iconButton}
                      aria-label={t('template.refresh')}
                      disabled={templatesLoading}
                      onClick={refreshTemplates}
                    >
                      <IconRefreshOutlineRegular />
                    </button>
                  )}
                </div>
                {needsTemplate ? (
                  <>
                    {resetRange !== null && (
                      <p className={css.reset} role="status">
                        {t('range.reset', { label: t(`range.${resetRange}`) })}
                      </p>
                    )}
                    {previewFailed && templatesError === null && (
                      <div className={css.failure} role="alert">
                        <p className={css.note}>{t('template.preview.failed')}</p>
                        <Button size="sm" variant="outline" disabled={previewRetrying || templatesLoading}
                          onClick={refreshTemplates}>{t('template.refresh')}</Button>
                      </div>
                    )}
                    <div className={css.tplGrid} role="radiogroup" aria-label={t('template.aria')}>
                      {templateShelfContent}
                    </div>
                  </>
                ) : (
                // The section never leaves the layout: a range that reads no
                // template shows why the shelf is empty instead of tearing the
                // panel's height out from under the operator.
                  <div className={css.guide}>
                    <strong className={css.guideTitle}>{t('template.guide.title')}</strong>
                  </div>
                )}
              </section>
              {canEditParameters && <section className={css.parameterSummary} aria-label={t('parameters.title')}>
                <div className={css.sectionHead}>
                  <span className={css.parameterTitle}>{t(alwaysPresent ? 'parameters.title' : 'parameters.optional')}</span>
                  <Button size="sm" variant="ghost" disabled={saving} onClick={editParameters}>{t('parameters.edit')}</Button>
                </div>
                <p className={css.parameterSummaryText}>{parameterSummary}</p>
                <span className={css.sectionTitle}>{t('parameters.scope', { folder: brandFolder ?? t('parameters.scope.root') })}</span>
              </section>}
            </div>
            <div id={`${groupName}-view-parameters-panel`} role="tabpanel" aria-labelledby={`${groupName}-view-parameters`}
              hidden={view !== 'parameters'}>
              {chosen?.parameterPage !== undefined && <ProductParametersForm
                relativePath={path} brandFolder={brandFolder}
                alwaysPresent={chosen.parameterPage.alwaysPresent}
                initialEnabled={path === selection.relativePath ? selection.parameterPageEnabled : undefined}
                visible={view === 'parameters'} onBack={backToSettings}
                readHistory={readParameterHistory} onChange={setParameterDraft}
                overflowField={overflowField} disabled={saving} t={t} />}
              {saveFailed && <p className={css.note} role="alert">{t('parameters.save.failed')}</p>}
            </div>
          </div>
        </div>
      </div>
      <div className={css.footer} hidden={editing}>
        {footerStatus}
        {replaceOpen ? (
          <div className={css.replace}>
            <span className={css.replaceBody}>{t('panel.replace.body')}</span>
            <Button size="sm" variant="ghost" onClick={cancelReplace}>
              {t('panel.cancel')}
            </Button>
            <Button size="sm" variant="primary" disabled={missing !== null} onClick={commit}>{t('panel.replace.accept')}</Button>
          </div>
        ) : (
          <>
            <Button size="sm" variant="ghost" disabled={saving || uploadBusy} onClick={cancelDismiss}>
              {t('panel.cancel')}
            </Button>
            <Button size="sm" variant="primary" disabled={missing !== null} onClick={fill}>
              {t('panel.fill')}
            </Button>
          </>
        )}
      </div>
      {enlarged !== null && (
        <ImageLightbox
          src={templateDisplaySrc(previewFrame ?? enlarged.preview)}
          alt={enlarged.name[language]}
          labels={{
            dialog: t('template.preview.dialog'),
            close: t('template.preview.close'),
            ...(previewMultiple ? {
              prev: t('template.preview.prev'),
              next: t('template.preview.next'),
              position: t('template.preview.position', { n: previewCursor + 1, total: previewSamples.length }),
            } : {}),
          }}
          onClose={closePreview}
          {...(previewMultiple ? {
            onPrev: () => { setPreviewIndex(current => (current - 1 + previewSamples.length) % previewSamples.length) },
            onNext: () => { setPreviewIndex(current => (current + 1) % previewSamples.length) },
            thumbnails: previewSamples.map((src, sampleIndex) => ({
              src: src.startsWith('api/product-pipeline/template-preview?') ? `${src}&thumb=1` : src,
              label: t('template.preview.thumb', { n: sampleIndex + 1 }),
            })),
            thumbnailIndex: previewCursor,
            onSelectThumbnail: setPreviewIndex,
          } : {})}
        />
      )}
      {originalGallery !== null && (
        <ProductOriginalLightbox gallery={originalGallery} t={t} onClose={closeOriginalPreview} />
      )}
    </div>
  )
}
