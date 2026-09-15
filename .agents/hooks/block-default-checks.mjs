#!/usr/bin/env node

import { readState, worktreeRoot } from './check-state.mjs'
import {
  allowResponse,
  denyResponse,
  extractShellCommand,
  isCursorDialect,
  readHookInput,
} from './hook-io.mjs'

const input = readHookInput()
const command = extractShellCommand(input)
const root = worktreeRoot()
const state = root === undefined ? undefined : readState(root)
const checksAuthorized = state !== undefined && state.mode !== 'closure'
const checkCommand = new RegExp(
  '\\b(?:pnpm|npm)\\b[^;&|]*\\b(?:run|exec)\\s+'
    + '(?:(?:test|typecheck|lint|build|hygiene|doc-sync|duplication|check|verify)'
    + '(?::[\\w-]+)*|docs:check|docs:build|website:build|constraints|knip|publint|doc-typecheck)\\b',
).test(command)
  || /\b(?:pnpm|npm)\s+(?:test|typecheck|lint|build)\b/.test(command)
  || /\bgit\s+diff\s+--check\b/.test(command)
  || /\b(?:vitest|tsc|oxlint|eslint|jscpd)\b/.test(command)
  || /\b(?:npx|bunx|yarn)\s+(?:vitest|tsc|oxlint|eslint|jscpd)\b/.test(command)
  || /\b(?:node|tsx)\b[^;&|]*\bscripts\/(?:run-gates|verify-[\w-]+|doc-typecheck|build)\.(?:ts|mjs)\b/.test(command)
  || /\b(?:bash|sh|zsh|pwsh|powershell)\b[^;&|]*(?:check|test|lint|verify|gate|coverage)\b/i.test(command)

if (!checkCommand || checksAuthorized) {
  if (isCursorDialect(input)) {
    process.stdout.write(allowResponse())
  } else {
    process.stdout.write(allowResponse('claude'))
  }
  process.exit(0)
}

const userMessage = '默认已关闭开发后检查。请显式输入 /dsh-check 后再执行检查。'
const agentMessage = 'Check command blocked. Only an explicit /dsh-check request enables repository checks.'

if (isCursorDialect(input)) {
  process.stdout.write(denyResponse('cursor', userMessage, agentMessage))
  process.exit(0)
}

process.stdout.write(denyResponse('claude', userMessage, agentMessage))
process.exit(0)
