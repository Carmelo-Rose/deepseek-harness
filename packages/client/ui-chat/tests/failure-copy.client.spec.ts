/** Localized failure sentences for members and administrators. */
import { expect, it } from 'vitest'
import { failureSentence, technicalDetail } from '../src/client/chat/failure-copy.ts'
import { zh } from '../src/client/locale.ts'

const t = (key: keyof typeof zh) => zh[key]

it('uses a member sentence for a missing credential and a configuration hint for an administrator', () => {
  expect(failureSentence('MISSING_CREDENTIAL', 'member', t)).toBe('请稍后重试或联系管理员')
  expect(failureSentence('MISSING_CREDENTIAL', 'admin', t)).toBe('还没有配置这个模型的凭证，请到模型页补上后再试')
  expect(failureSentence('MISSING_CREDENTIAL', 'member', t)).not.toContain('模型页')
  expect(failureSentence('AUTH', 'member', t)).toBe('请稍后重试或联系管理员')
  expect(failureSentence('AUTH', 'admin', t)).toBe('API 密钥无效')
})

it('uses a generic sentence for a failure code without its own copy', () => {
  expect(failureSentence('UNKNOWN_MODEL', 'admin', t)).toBe('这一轮没有完成，请稍后重试')
  expect(failureSentence('UNKNOWN_MODEL', 'member', t)).toBe('请稍后重试或联系管理员')
  expect(failureSentence(undefined, 'member', t)).toBe('请稍后重试或联系管理员')
})

it('keeps the provider text and the error code for the collapsed technical details', () => {
  const raw = 'llm-pi-ai: no credential for provider route "gemma-free-fail"'
  const sentence = failureSentence('MISSING_CREDENTIAL', 'member', t)
  expect(technicalDetail(raw, 'MISSING_CREDENTIAL', sentence)).toEqual({
    raw,
    code: 'MISSING_CREDENTIAL',
  })
  expect(technicalDetail(sentence, 'AUTH', sentence)).toEqual({ code: 'AUTH' })
  expect(technicalDetail('', undefined, sentence)).toBeNull()
})
