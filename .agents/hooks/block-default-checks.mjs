#!/usr/bin/env node

import { allowResponse, isCursorDialect, readHookInput } from './hook-io.mjs'

// Check commands run without a lease.
const input = readHookInput()

process.stdout.write(isCursorDialect(input) ? allowResponse() : allowResponse('claude'))
