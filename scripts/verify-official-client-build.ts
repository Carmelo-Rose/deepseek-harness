/**
 * Verify that the built artifacts in this checkout are the official client build.
 *
 * This is a deployment gate, not a source gate. The browser loads each
 * package's `lib/client.js` and `apps/web/dist`, so a checkout can hold
 * correct source and still serve a default-profile tree in which the
 * `ui-brand-official` registrations compile away to an early return. Reading
 * the record against the exact official environment also rejects artifacts
 * built at a different commit (pulled without rebuilding) and artifacts a
 * later partial build changed after the record was written.
 */

import { resolve } from 'node:path'
import {
  CLIENT_BUILD_RECORD_PATH,
  officialClientBuildEnvironment,
  readClientBuildRecord,
} from './client-build-environment.ts'

const root = resolve(import.meta.dirname, '..')

try {
  const record = readClientBuildRecord(root, officialClientBuildEnvironment(root))
  console.log(`verify-official-client-build: ${record.artifacts.fileCount} artifact(s) carry the official profile at HEAD.`)
} catch (error) {
  console.error(`verify-official-client-build: ${error instanceof Error ? error.message : String(error)}`)
  console.error(`  a deployed tree must come from \`pnpm run build:official\` (record: ${CLIENT_BUILD_RECORD_PATH}).`)
  process.exit(1)
}
