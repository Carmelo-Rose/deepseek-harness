#!/usr/bin/env node

import { allowResponse, isCursorDialect, readHookInput } from './hook-io.mjs'

// Check commands run without a lease; the lease recorded by
// track-check-permission.mjs gates only the lefthook jobs that
// run-checked-git-hook-job.mjs runs under mode `cp`.
const input = readHookInput()

process.stdout.write(isCursorDialect(input) ? allowResponse() : allowResponse('claude'))
