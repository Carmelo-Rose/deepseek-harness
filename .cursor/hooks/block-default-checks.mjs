#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { readState, worktreeRoot } from './check-state.mjs'

const input = JSON.parse(readFileSync(0, 'utf8'))
const command = typeof input.command === 'string' ? input.command : ''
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
  process.stdout.write('{"permission":"allow"}\n')
} else {
  process.stdout.write(JSON.stringify({
    permission: 'deny',
    user_message: '默认已关闭开发后检查。请显式输入 /dsh-check 后再执行检查。',
    agent_message: 'Check command blocked. Only an explicit /dsh-check request enables repository checks.',
  }) + '\n')
}
