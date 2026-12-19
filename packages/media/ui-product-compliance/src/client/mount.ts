/** Mount the generated Remote contribution and register product inspection UI. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution, TypertRemoteNamespace, RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-file-upload/client'
import type { ComplianceProductId, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import type {} from '@deepseek-ai/dsh-product-compliance/remote'
import { uiActionRecorderFrom } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { ComplianceChip } from './ComplianceChip.tsx'
import { ComplianceToolView } from './ComplianceToolView.tsx'
import { ReportCard, ReportTitle } from './ReportCard.tsx'
import { ReportPanel, type ReportPanelActions } from './ReportPanel.tsx'
import { reportDefinition } from './report-definition.ts'
import { ComplianceActionError, ComplianceForwardError, parseReportAddress, reportAddress, shareAddress, type ComplianceApi } from './api.ts'
import { forwardFailureText } from './forward-text.ts'
import { reportResource, imageResource, createReportRefresh, createReportUpdates } from './report-resource.ts'
import { prefillQuestion } from './prefill.ts'
import { zh, en, ja, es, fr, de, ru, pt } from './locales.ts'
import { submitCompliance } from './submission.ts'
import { complianceMaterials, type ComplianceSelection } from './grouping.ts'
import { isComplianceFolderMaterial } from './grouping.ts'
import { FolderAttachments, SubmittedFolderAttachments } from './FolderAttachments.tsx'
import { createComplianceIntakeState } from './intake-state.ts'
import { readComplianceSubmissionFolders } from './folder-source.ts'

/** Required browser services; all registrations leave with this plugin fiber. */
export const inject = ['slots', 'remote', 'sessions', 'locale', 'conversation', 'uiConversation', 'resources', 'fileUpload', 'sidebarRight', 'sidebarRightTabs']

/**
 * Mount the generated Host face and register intake, reports, and resources.
 * @param ctx - browser plugin context.
 * @param contribution - generated Remote descriptors supplied by the built entry.
 * @returns after the generated Remote contribution is available.
 */
export async function mountProductCompliance(ctx: Context, contribution: TypertRemoteContribution): Promise<void> {
  const recordUiAction = uiActionRecorderFrom(ctx)
  const locale = 'productCompliance'
  const id = '@deepseek-ai/dsh-ui-product-compliance'
  ctx.effect(() => ctx.locale.register(locale, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'product-compliance: locale')
  const t = ctx.locale.bind(locale)
  const intakes = new WeakMap<Context, ReturnType<typeof createComplianceIntakeState>>()
  const intakeFor = (sessionId: SessionId): ReturnType<typeof createComplianceIntakeState> => {
    const scope = ctx.sessions.scope(sessionId)
    if (scope === undefined) throw /* plain-error: intakeFor throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Inspection requires a live Session scope')
    const existing = intakes.get(scope)
    if (existing !== undefined) return existing
    const intake = createComplianceIntakeState()
    intakes.set(scope, intake)
    const clearFolders = (): void => {
      const input = ctx.conversation.input.for(scope)
      for (const material of complianceMaterials(ctx.conversation.resolveDraftAttachments(input.state.getSnapshot().attachmentIds))) {
        if (!isComplianceFolderMaterial(material)) continue
        input.removeAttachment(material.attachment.id)
        ctx.conversation.releaseDraftAttachment(material.attachment.id)
      }
      const available = ctx.conversation.resolveDraftAttachments(input.state.getSnapshot().attachmentIds)
      input.pruneAttachments(available.map(attachment => attachment.id))
      intake.setUncertain(false)
    }
    ctx.effect(() => scope.effect(() => {
      const unsubscribe = ctx.conversation.toolFocus.storeFor(sessionId).subscribe(() => {
        if (ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot() !== 'product-compliance') clearFolders()
      })
      return () => { unsubscribe(); clearFolders() }
    }), 'product-compliance: folder drafts follow mode focus')
    return intake
  }
  async function value<T>(result: Promise<RemoteResult<T>>, signal?: AbortSignal): Promise<T> {
    const response = await result
    signal?.throwIfAborted()
    if (!response.ok) {
      if (response.error.code === 'product-compliance/forward') {
        throw new ComplianceForwardError(forwardFailureText(t, response.error.details), response.error.details.reason)
      }
      let message: string
      if (response.error.code === 'product-compliance/unavailable') message = t(`error.${response.error.details.reason}`)
      else if (response.error.code === 'product-compliance/invalid-link') message = t('submit.invalidLink')
      else message = t('operationFailed')
      throw new ComplianceActionError(message)
    }
    return response.value
  }
  await ctx.remote.$mount(contribution)
  const remote = (): TypertRemoteNamespace<'productCompliance'> => ctx.get('remote.productCompliance') as TypertRemoteNamespace<'productCompliance'>
  const reportRefresh = createReportRefresh()
  ctx.on('connection/reset', () => { reportRefresh.reconnect() })
  const api: ComplianceApi = {
    capabilities: (session, signal) => value(remote().capabilities(session, {}), signal),
    start: (session, request, signal) => value(remote().start(session, request, signal), signal),
    report: (session, request, signal) => value(remote().report(session, request), signal),
    refreshReport: (session, reportId) => { reportRefresh.request(reportAddress(session, reportId)) },
    masterChoices: (session, request, signal) => value(remote().masterChoices(session, request), signal),
    selectMaster: async (session, request, signal) => { await value(remote().selectMaster(session, request), signal) },
    list: (session, signal) => value(remote().list(session, {}), signal),
    cancel: (session, request, signal) => value(remote().cancel(session, request), signal),
    resume: (session, request, signal) => value(remote().resume(session, request), signal),
    exportReport: (session, request, signal) => value(remote().exportReport(session, request), signal),
    forwardOptions: (session, request, signal) => value(remote().forwardOptions(session, request), signal),
    forwardWecom: (session, request, signal) => value(remote().forwardWecom(session, request), signal),
    shareReport: (session, request, signal) => value(remote().shareReport(session, request), signal),
    sharedReports: async (session, signal) => (await value(remote().sharedReports(session, {}), signal)).reports,
    sharedReport: (session, request, signal) => value(remote().sharedReport(session, request), signal),
    asset: (session, request, signal) => value(remote().asset(session, request, signal)),
    // An admitted lease must reach the caller so closing during acquisition can release it.
    takeControl: (session, request) => value(remote().takeControl(session, request)),
    browserFrame: (session, request, signal) => value(remote().browserFrame(session, request), signal),
    browserInput: (session, request, signal) => value(remote().browserInput(session, request), signal),
    releaseControl: (session, request, signal) => value(remote().releaseControl(session, request), signal),
    logout: (session, signal) => value(remote().logout(session, {}), signal),
    account: (session, signal) => value(remote().account(session, {}), signal),
    loginOpen: session => value(remote().loginOpen(session, {})),
    loginFrame: (session, controlId, signal) => value(remote().loginFrame(session, { controlId }), signal),
    loginInput: (session, controlId, action, signal) => value(remote().loginInput(session, { controlId, action }), signal),
    loginClose: (session, controlId) => value(remote().loginClose(session, { controlId })),
    upload: async (session, file, relativePath, signal) => {
      const result = await ctx.fileUpload.upload(session, file, file.name, signal)
      if (!result.ok) throw new ComplianceActionError(t('uploadFailed'))
      return { receiptId: result.value.receiptId, relativePath }
    },
  }
  const open = (sessionId: SessionId, reportId: ComplianceReportId, productId?: ComplianceProductId, findingId?: string): void => {
    let params: { product: ComplianceProductId; finding?: string } | undefined
    if (productId !== undefined) params = {
      product: productId, ...(findingId === undefined ? {} : { finding: findingId }),
    }
    ctx.sidebarRight.openResourceIn(sessionId, reportAddress(sessionId, reportId),
      params === undefined ? undefined : { params })
  }
  const prefill: ReportPanelActions['prefill'] = (sessionId, text) => {
    const scope = ctx.sessions.scope(sessionId)
    if (scope === undefined) return 'occupied'
    const input = ctx.conversation.input.for(scope)
    const outcome = prefillQuestion(input.state.getSnapshot(), ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot(), text, {
      setDraft: (value) => { input.setDraft(value) }, focus: () => { input.focus() },
    })
    if (outcome === 'filled') ctx.conversation.toolFocus.set(sessionId, null)
    return outcome
  }
  ctx.effect(() => ctx.resources.register(reportResource(api, reportRefresh)), 'product-compliance: report resource')
  ctx.effect(() => ctx.resources.register(imageResource(api)), 'product-compliance: image resource')
  ctx.effect(() => ctx.uiConversation.events.register(reportDefinition), 'product-compliance: report node')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id, kind: 'product-compliance', patterns: ['dsh-resource://product-compliance/**'], priority: 'builtin',
    canOpen: address => parseReportAddress(address) !== undefined,
    title: () => t('reportTitle'),
  }), 'product-compliance: report tab')
  ctx.slots.inject('conversation.input.left', () => {
    const unregister = ctx.slots.register({
      name: 'conversation.input.left', id: 'product-compliance', order: 41, locale,       label: () => t('title'),
      inject: (sessionId: SessionId) => ({
        setFocus: (focused: string | null) => {
          ctx.conversation.toolFocus.set(sessionId, focused, { hidesModelSeat: focused === 'product-compliance' })
        },
        focusInput: () => {
          const scope = ctx.sessions.scope(sessionId)
          if (scope !== undefined) ctx.conversation.input.for(scope).focus()
        },
        registerSubmitInterceptor: (interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1]) =>
          ctx.conversation.registerSubmitInterceptor(sessionId, interceptor),
        materials: (ids: readonly DraftAttachmentId[]) => complianceMaterials(ctx.conversation.resolveDraftAttachments(ids)),
        submit: async (request: Parameters<typeof submitCompliance>[0], selection?: ComplianceSelection) => {
          const intake = intakeFor(sessionId)
          const outcome = await submitCompliance(request, {
            api,
            resolveAttachments: ids => ctx.conversation.resolveDraftAttachments(ids),
            serializeAttachments: (ids, signal) => ctx.conversation.serializeDraftAttachments(ids, signal),
            releaseAttachment: (attachmentId) => { ctx.conversation.releaseDraftAttachment(attachmentId) },
            t,
          }, selection)
          if (outcome.kind === 'error' && outcome.uncertain === true) intake.setUncertain(true)
          return outcome
        },
        createDrafts: (files: readonly File[]) => files.flatMap(file => ctx.conversation.createDrafts(sessionId, [file],
          file.webkitRelativePath ? { upload: 'manual', kind: 'file' } : undefined)).map(file => file.id),
        releaseDrafts: (ids: readonly DraftAttachmentId[]) => {
          for (const id of ids) ctx.conversation.releaseDraftAttachment(id)
        },
        listShared: () => api.sharedReports(sessionId),
        openShared: (reportId: ComplianceReportId) => {
          ctx.sidebarRight.openResourceIn(sessionId, shareAddress(sessionId, reportId))
        },
        takeReview: () => intakeFor(sessionId).takeReview(),
        setUncertain: (uncertain: boolean) => { intakeFor(sessionId).setUncertain(uncertain) },
        hooks: { toolFocus: ctx.conversation.toolFocus.storeFor(sessionId), intake: intakeFor(sessionId).state },
      }),
    }, ComplianceChip)
    return () => {
      unregister()
      ctx.conversation.toolFocus.release('product-compliance')
    }
  })
  ctx.slots.inject('conversation.input.attachments.presentation', () => ctx.slots.register({
    name: 'conversation.input.attachments.presentation', locale,
    select: owner => owner.attachments.some(attachment => isComplianceFolderMaterial({ attachment, relativePath: '' })) ? true : null,
    inject: (sessionId: SessionId) => ({
      requestReview: () => { intakeFor(sessionId).requestReview() },
      hooks: { intake: intakeFor(sessionId).state },
    }),
  }, FolderAttachments))
  ctx.slots.inject('conversation.chat.user.attachments', () => ctx.slots.register({
    name: 'conversation.chat.user.attachments', locale,
    select: (owner) => {
      const folders = readComplianceSubmissionFolders(owner.source)
      if (folders === undefined) return null
      const complete = folders.every(folder => folder.materials.every(material => owner.attachments.some((attachment) => {
        if (attachment.contentIndex !== material.contentIndex) return false
        return attachment.type === 'file' ? attachment.file.attachmentId === material.attachmentId
          : 'attachment' in attachment.image && attachment.image.attachment.attachmentId === material.attachmentId
      })))
      return complete ? true : null
    },
  }, SubmittedFolderAttachments))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview', key: 'product_compliance_check', locale,
  }, ComplianceToolView))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'product-compliance', locale,
    inject: (sessionId: SessionId) => ({
      sessionId,
      openReport: (reportId: ComplianceReportId, productId?: ComplianceProductId, findingId?: string) => {
        open(sessionId, reportId, productId, findingId)
      },
      refreshReport: (reportId: ComplianceReportId) => { api.refreshReport(sessionId, reportId) },
      useReportUpdates: createReportUpdates((reportId) => { api.refreshReport(sessionId, reportId) }),
      recordUiAction,
    }),
  }, ReportCard))
  ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: id, locale,
  }, ReportTitle))
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: id, locale,
    inject: () => ({ api, prefill }),
  }, ReportPanel))
}
