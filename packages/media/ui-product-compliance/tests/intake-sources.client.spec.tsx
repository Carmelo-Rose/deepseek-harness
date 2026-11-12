// @vitest-environment jsdom
/** Direct submission routes composer input, reuses receipts, and retains failed attempts. */
import { describe, expect, it, vi } from 'vitest'
import type {
  ComposerAttachment, ComposerSubmitRequest, DraftAttachmentId,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { FileUploadReceiptId } from '@deepseek-ai/dsh-client-file-upload/client'
import { ComplianceActionError, type ComplianceApi } from '../src/client/api.ts'
import { COMPLIANCE_USER_PROMPT_PREFIX, complianceDraft, complianceSource, routeComplianceDraft } from '../src/client/prompt.ts'
import { submitCompliance, type ComplianceSubmissionActions } from '../src/client/submission.ts'
import { complianceMaterials } from '../src/client/grouping.ts'
import { SESSION, capabilities, makeApi, t } from './fixtures.client.ts'

const FIRST = 'draft-first' as DraftAttachmentId
const SECOND = 'draft-second' as DraftAttachmentId
const TAOBAO = 'https://item.taobao.com/item.htm?id=12345'
const TMALL = 'https://detail.tmall.com/item.htm?id=45678'

function send(text: string, attachmentIds: readonly DraftAttachmentId[] = []): ComposerSubmitRequest {
  return {
    sessionId: SESSION, text, draftText: text, references: [], attachmentIds,
    mode: 'queue', signal: new AbortController().signal,
    composerFocus: { id: 'product-compliance', direct: true },
  }
}

function fileAttachment(id: DraftAttachmentId, file: File): ComposerAttachment {
  return { kind: 'file', id, file }
}

function imageAttachment(id: DraftAttachmentId, file: File): ComposerAttachment {
  return { kind: 'image', id, file, previewUrl: `blob:${String(id)}` }
}

function nested(contents: string, name: string, relativePath: string): File {
  const file = new File([contents], name)
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath })
  return file
}

function harness(overrides: Partial<ComplianceSubmissionActions> = {}) {
  const api = makeApi()
  const releaseAttachment = vi.fn()
  const actions: ComplianceSubmissionActions = {
    api,
    resolveAttachments: () => [],
    serializeAttachments: vi.fn(async () => ({ attachments: [] })),
    releaseAttachment,
    t,
    ...overrides,
  }
  return { actions, api: actions.api, releaseAttachment }
}

describe('direct input routing', () => {
  it('adds the fixed instruction once while preserving an existing draft', () => {
    expect(complianceDraft('')).toBe(COMPLIANCE_USER_PROMPT_PREFIX)
    expect(complianceDraft('  ')).toBe(COMPLIANCE_USER_PROMPT_PREFIX)
    expect(complianceDraft('商品文案')).toBe(`${COMPLIANCE_USER_PROMPT_PREFIX}\n商品文案`)
    expect(complianceDraft(`${COMPLIANCE_USER_PROMPT_PREFIX}\n商品文案`))
      .toBe(`${COMPLIANCE_USER_PROMPT_PREFIX}\n商品文案`)
  })

  it('distinguishes empty, link, text, and attachment-priority submissions', () => {
    expect(routeComplianceDraft(COMPLIANCE_USER_PROMPT_PREFIX, false)).toEqual({ kind: 'empty' })
    expect(routeComplianceDraft(`${COMPLIANCE_USER_PROMPT_PREFIX}\n${TAOBAO}，\n说明 ${TMALL}.`, false))
      .toEqual({ kind: 'links', urls: [TAOBAO, TMALL] })
    expect(routeComplianceDraft(`${COMPLIANCE_USER_PROMPT_PREFIX}\n普通商品文案`, false))
      .toEqual({ kind: 'materials', text: '普通商品文案' })
    expect(routeComplianceDraft(`${COMPLIANCE_USER_PROMPT_PREFIX}\n说明 ${TAOBAO}`, true))
      .toEqual({ kind: 'materials', text: `说明 ${TAOBAO}` })
    expect(routeComplianceDraft(COMPLIANCE_USER_PROMPT_PREFIX, true)).toEqual({ kind: 'materials' })
  })

  it('routes every URL as a link before Host validation, including a non-Taobao URL', () => {
    const route = routeComplianceDraft(`${COMPLIANCE_USER_PROMPT_PREFIX}\nhttps://example.com/product`, false)
    expect(route).toEqual({ kind: 'links', urls: ['https://example.com/product'] })
    if (route.kind !== 'links') throw new Error('expected links')
    expect(complianceSource(route, [])).toEqual(route)
  })
})

describe('direct compliance submission', () => {
  it('submits manual folder originals through cached file receipts with their folder origins', async () => {
    const attachment = { ...fileAttachment(FIRST, nested('original bytes', 'main.png', '商品A/主图/main.png')), uploadPolicy: 'manual' as const }
    const { actions, api } = harness({ resolveAttachments: () => [attachment],
      serializeAttachments: vi.fn(async () => ({ attachments: [{ type: 'file' as const, receiptId: 'original' as FileUploadReceiptId }] })),
    })
    const materials = complianceMaterials([attachment])
    await expect(submitCompliance(send('', [FIRST]), actions, {
      materials, groups: [{ name: '商品A', paths: ['商品A/主图/main.png'] }],
    })).resolves.toEqual({ kind: 'success' })
    expect(api.upload).not.toHaveBeenCalled()
    expect(api.start).toHaveBeenCalledWith(SESSION, {
      userText: '', folderOrigins: [{ name: '商品A', paths: ['商品A/主图/main.png'] }],
      source: { kind: 'materials', grouping: 'single', files: [{ receiptId: 'original', relativePath: '商品A/主图/main.png' }],
        groups: [{ name: '商品A', paths: ['商品A/主图/main.png'] }] },
    }, expect.any(AbortSignal))
  })

  it('submits reviewed product groups over the exact uploaded paths without duplicating copied text', async () => {
    const attachments = [fileAttachment(FIRST, new File(['a'], 'a.zip')), fileAttachment(SECOND, new File(['b'], 'b.txt'))]
    const { actions, api } = harness({ resolveAttachments: () => attachments,
      serializeAttachments: vi.fn(async () => ({ attachments: [
        { type: 'file' as const, receiptId: 'zip' as FileUploadReceiptId },
        { type: 'file' as const, receiptId: 'text' as FileUploadReceiptId },
      ] })) })
    const groups = [{ name: '商品 A', paths: ['a.zip'], text: '商品 A 文案' }, { name: '商品 B', paths: ['b.txt'] }]
    await expect(submitCompliance(send('商品 A 文案', [FIRST, SECOND]), actions, { materials: complianceMaterials(attachments), groups }))
      .resolves.toEqual({ kind: 'success' })
    expect(api.start).toHaveBeenCalledWith(SESSION, { userText: '商品 A 文案', source: {
      kind: 'materials', grouping: 'single', groups, files: [
        { receiptId: 'zip', relativePath: 'a.zip' }, { receiptId: 'text', relativePath: 'b.txt' },
      ],
    } }, expect.any(AbortSignal))
  })
  it('submits every extracted link without serializing attachments', async () => {
    const { actions, api, releaseAttachment } = harness()
    await expect(submitCompliance(send(`${COMPLIANCE_USER_PROMPT_PREFIX}\n${TAOBAO}\n${TMALL}`), actions))
      .resolves.toEqual({ kind: 'success' })
    expect(api.start).toHaveBeenCalledWith(SESSION, {
      source: { kind: 'links', urls: [TAOBAO, TMALL] },
      userText: `${COMPLIANCE_USER_PROMPT_PREFIX}\n${TAOBAO}\n${TMALL}`,
    }, expect.any(AbortSignal))
    expect(actions.serializeAttachments).not.toHaveBeenCalled()
    expect(api.upload).not.toHaveBeenCalled()
    expect(releaseAttachment).not.toHaveBeenCalled()
  })

  it('reuses ordinary-file receipts, uploads images, and preserves folder paths and order', async () => {
    const image = imageAttachment(FIRST, nested('image', 'main.png', '商品A/主图/main.png'))
    const spreadsheet = fileAttachment(SECOND, nested('sheet', 'data.xlsx', '商品A/data.xlsx'))
    const receipt = 'generic-receipt' as FileUploadReceiptId
    const imageReceipt = 'image-receipt' as FileUploadReceiptId
    const serializeAttachments = vi.fn(async () => ({ attachments: [{ type: 'file' as const, receiptId: receipt }] }))
    const upload: ComplianceApi['upload'] = vi.fn(async (_session: typeof SESSION, _file: File, relativePath: string) => ({
      receiptId: imageReceipt, relativePath,
    }))
    const api = makeApi({ upload })
    const { actions, releaseAttachment } = harness({
      api, resolveAttachments: () => [image, spreadsheet], serializeAttachments,
    })

    const copy = '文案 https://example.com/product'
    await expect(submitCompliance(send(`${COMPLIANCE_USER_PROMPT_PREFIX}\n${copy}`, [FIRST, SECOND]), actions))
      .resolves.toEqual({ kind: 'success' })

    expect(serializeAttachments).toHaveBeenCalledWith([SECOND], expect.any(AbortSignal))
    expect(api.upload).toHaveBeenCalledWith(SESSION, image.file, '商品A/主图/main.png', expect.any(AbortSignal))
    expect(api.start).toHaveBeenCalledWith(SESSION, { source: {
      kind: 'materials', grouping: 'single', text: copy,
      files: [
        { receiptId: imageReceipt, relativePath: '商品A/主图/main.png' },
        { receiptId: receipt, relativePath: '商品A/data.xlsx' },
      ],
    }, userText: `${COMPLIANCE_USER_PROMPT_PREFIX}\n${copy}` }, expect.any(AbortSignal))
    expect(releaseAttachment.mock.calls).toEqual([[FIRST], [SECOND]])
  })

  it('keeps the fixed sentence when no actual content exists', async () => {
    const { actions, api } = harness()
    await expect(submitCompliance(send(COMPLIANCE_USER_PROMPT_PREFIX), actions))
      .resolves.toEqual({ kind: 'error', text: t('submit.addContent') })
    expect(api.capabilities).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
  })

  it('uploads different screenshots with the same browser filename as separate materials', async () => {
    const images = [
      imageAttachment(FIRST, new File(['first screenshot'], 'image.png', { type: 'image/png' })),
      imageAttachment(SECOND, new File(['second screenshot'], 'image.png', { type: 'image/png' })),
    ]
    const upload = vi.fn<ComplianceApi['upload']>(async (_session, _file, relativePath) => ({
      receiptId: relativePath as FileUploadReceiptId, relativePath,
    }))
    const api = makeApi({ upload })
    const { actions } = harness({ api, resolveAttachments: () => images })
    await expect(submitCompliance(send(COMPLIANCE_USER_PROMPT_PREFIX, [FIRST, SECOND]), actions))
      .resolves.toEqual({ kind: 'success' })
    expect(upload).toHaveBeenNthCalledWith(1, SESSION, images[0]?.file, 'material-1/image.png', expect.any(AbortSignal))
    expect(upload).toHaveBeenNthCalledWith(2, SESSION, images[1]?.file, 'material-2/image.png', expect.any(AbortSignal))
    expect(api.start).toHaveBeenCalledWith(SESSION, {
      source: { kind: 'materials', grouping: 'single', files: [
        { receiptId: 'material-1/image.png', relativePath: 'material-1/image.png' },
        { receiptId: 'material-2/image.png', relativePath: 'material-2/image.png' },
      ] }, userText: COMPLIANCE_USER_PROMPT_PREFIX,
    }, expect.any(AbortSignal))
  })

  it('keeps a non-Taobao link available when Host rejects it', async () => {
    const api = makeApi({ start: vi.fn(async () => {
      throw new ComplianceActionError(t('submit.invalidLink'))
    }) })
    const { actions, releaseAttachment } = harness({ api })
    await expect(submitCompliance(send(`${COMPLIANCE_USER_PROMPT_PREFIX}\nhttps://example.com/product`), actions))
      .resolves.toEqual({ kind: 'error', text: t('submit.invalidLink') })
    expect(releaseAttachment).not.toHaveBeenCalled()
  })

  it('keeps every attachment available when a materials start fails', async () => {
    const attachment = fileAttachment(FIRST, new File(['copy'], 'copy.txt'))
    const api = makeApi({ start: vi.fn(async () => {
      throw new ComplianceActionError(t('operationFailed'))
    }) })
    const { actions, releaseAttachment } = harness({
      api, resolveAttachments: () => [attachment],
      serializeAttachments: vi.fn(async () => ({ attachments: [{
        type: 'file' as const, receiptId: 'receipt' as FileUploadReceiptId,
      }] })),
    })
    await expect(submitCompliance(send(`${COMPLIANCE_USER_PROMPT_PREFIX}\n商品文案`, [FIRST]), actions))
      .resolves.toEqual({ kind: 'error', text: t('operationFailed') })
    expect(releaseAttachment).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'link count', text: `${COMPLIANCE_USER_PROMPT_PREFIX}\n${TAOBAO}\n${TMALL}`,
      attachments: [] as ComposerAttachment[], ids: [] as DraftAttachmentId[],
      limits: { maxProducts: 1 }, message: t('submit.tooManyLinks', { count: 1 }),
    },
    {
      name: 'text length', text: `${COMPLIANCE_USER_PROMPT_PREFIX}\nlong`,
      attachments: [] as ComposerAttachment[], ids: [] as DraftAttachmentId[],
      limits: { maxTextCharacters: 3 }, message: t('submit.textTooLong', { count: 3 }),
    },
    {
      name: 'file count', text: COMPLIANCE_USER_PROMPT_PREFIX,
      attachments: [fileAttachment(FIRST, new File(['a'], 'a.txt')), fileAttachment(SECOND, new File(['b'], 'b.txt'))],
      ids: [FIRST, SECOND], limits: { maxFiles: 1 }, message: t('tooManyFiles'),
    },
    {
      name: 'duplicate path', text: COMPLIANCE_USER_PROMPT_PREFIX,
      attachments: [fileAttachment(FIRST, nested('a', 'same.txt', '目录/same.txt')), fileAttachment(SECOND, nested('b', 'same.txt', '目录/same.txt'))],
      ids: [FIRST, SECOND], limits: {}, message: t('fileDuplicate'),
    },
    {
      name: 'file size', text: COMPLIANCE_USER_PROMPT_PREFIX,
      attachments: [fileAttachment(FIRST, new File(['large'], 'large.txt'))],
      ids: [FIRST], limits: { maxFileBytes: 4 }, message: t('tooLarge'),
    },
  ])('rejects $name before upload and keeps the complete attempt', async ({ text, attachments, ids, limits, message }) => {
    const api = makeApi({ capabilities: vi.fn(async () => ({
      ...capabilities, limits: { ...capabilities.limits, ...limits },
    })) })
    const serializeAttachments = vi.fn(async () => ({ attachments: [] }))
    const { actions, releaseAttachment } = harness({
      api, resolveAttachments: () => attachments, serializeAttachments,
    })
    await expect(submitCompliance(send(text, ids), actions)).resolves.toEqual({ kind: 'error', text: message })
    expect(serializeAttachments).not.toHaveBeenCalled()
    expect(api.upload).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
    expect(releaseAttachment).not.toHaveBeenCalled()
  })

  it('contains missing drafts and upload failures without consuming any attachment', async () => {
    const missing = harness({ resolveAttachments: () => [] })
    await expect(submitCompliance(send(COMPLIANCE_USER_PROMPT_PREFIX, [FIRST]), missing.actions))
      .resolves.toEqual({ kind: 'error', text: t('uploadFailed') })
    expect(missing.releaseAttachment).not.toHaveBeenCalled()

    const image = imageAttachment(FIRST, new File(['image'], 'image.png', { type: 'image/png' }))
    const failed = harness({
      api: makeApi({ upload: vi.fn(async () => { throw new Error('private upload failure') }) }),
      resolveAttachments: () => [image],
    })
    await expect(submitCompliance(send(COMPLIANCE_USER_PROMPT_PREFIX, [FIRST]), failed.actions))
      .resolves.toEqual({ kind: 'error', text: t('operationFailed') })
    expect(failed.releaseAttachment).not.toHaveBeenCalled()

    const ordinary = fileAttachment(FIRST, new File(['copy'], 'copy.txt'))
    const serialization = harness({
      resolveAttachments: () => [ordinary],
      serializeAttachments: vi.fn(async () => { throw new Error('private receipt failure') }),
    })
    await expect(submitCompliance(send(COMPLIANCE_USER_PROMPT_PREFIX, [FIRST]), serialization.actions))
      .resolves.toEqual({ kind: 'error', text: t('uploadFailed') })
    expect(serialization.releaseAttachment).not.toHaveBeenCalled()
  })

  it('preserves the draft and reports an unknown outcome after a start transport failure', async () => {
    const { actions, api, releaseAttachment } = harness({ api: makeApi({ start: vi.fn(async () => { throw new Error('transport') }) }) })
    await expect(submitCompliance(send(TAOBAO), actions)).resolves.toEqual({ kind: 'error', uncertain: true, text: t('submit.unknownOutcome') })
    expect(api.start).toHaveBeenCalledOnce()
    expect(releaseAttachment).not.toHaveBeenCalled()
  })
})
