#!/usr/bin/env node

import { readFileSync } from 'node:fs'
import { applyAuthorization, worktreeRoot } from './check-state.mjs'
import { continueResponse, isCursorDialect, readHookInput } from './hook-io.mjs'

const input = readHookInput()
const prompt = [input.prompt, input.text, input.userMessage, input.value]
  .find(value => typeof value === 'string')
const mode = typeof prompt === 'string'
  ? /^\s*\/dsh-check(?:\s+(\S+))?(?:\s|$)/.exec(prompt)?.[1] ?? 'all'
  : undefined
const checkRequested = typeof prompt === 'string'
  && /^\s*\/dsh-check(?:\s|$)/.test(prompt)
const root = worktreeRoot()

if (root !== undefined && checkRequested) {
  applyAuthorization(root, mode === undefined ? 'all' : mode)
} else if (root !== undefined) {
  applyAuthorization(root, 'closure')
}

if (isCursorDialect(input)) {
  process.stdout.write(continueResponse())
}
