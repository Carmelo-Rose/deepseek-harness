#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { clearState, worktreeRoot, writeState } from './check-state.mjs'

const input = JSON.parse(readFileSync(0, 'utf8'))
const prompt = [input.prompt, input.text, input.userMessage, input.value]
  .find(value => typeof value === 'string')
const mode = typeof prompt === 'string'
  ? /^\s*\/dsh-check(?:\s+(\S+))?(?:\s|$)/.exec(prompt)?.[1] ?? 'all'
  : undefined
const checkRequested = typeof prompt === 'string'
  && /^\s*\/dsh-check(?:\s|$)/.test(prompt)
const root = worktreeRoot()

if (root !== undefined && checkRequested && mode !== 'closure') {
  writeState(root, mode)
} else if (root !== undefined && checkRequested && mode === 'closure') {
  clearState(root)
} else if (root !== undefined) {
  clearState(root)
}

process.stdout.write('{"permission":"allow"}\n')
