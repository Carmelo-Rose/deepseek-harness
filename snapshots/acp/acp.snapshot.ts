/** Recorded ACP protocol behavior through the shipped `dsh --profile acp` interface. */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  defineAcpSnapshotSuite,
  parseSnapshotManifest,
  sessionFixtureNames,
  type Scenario,
  type SnapshotSuiteOptions,
} from '@deepseek-ai/dsh-session-snapshot'

const corpusDir = fileURLToPath(new URL('./', import.meta.url))
const windowsConfig = join(corpusDir, 'windows-fs-same-mode', 'cordis.yml')

function snapshotMode(value: string | undefined): SnapshotSuiteOptions['mode'] {
  switch (value) {
    case undefined:
    case '':
    case 'replay': return 'replay'
    case 'record': return 'record'
    case 'refresh': return 'refresh'
    default: throw new Error(`unknown DSH_SNAPSHOT mode: ${value}`)
  }
}

const controllerCases: readonly {
  readonly name: string
  readonly hasModelTurn: boolean
  readonly configPath?: string
}[] = [
  { name: 'handshake', hasModelTurn: false },
  { name: 'reject-extra-dirs', hasModelTurn: false },
  { name: 'cancel', hasModelTurn: true },
  { name: 'cancel-tool-calls', hasModelTurn: true },
  { name: 'escalation-approved', hasModelTurn: true },
  { name: 'escalation-rejected', hasModelTurn: true },
  { name: 'fs-escalation-approved', hasModelTurn: true },
  { name: 'fs-same-mode', hasModelTurn: true },
  { name: 'windows-fs-same-mode', hasModelTurn: true, configPath: windowsConfig },
  { name: 'windows-cancel', hasModelTurn: true, configPath: windowsConfig },
  { name: 'windows-fs-escalation-approved', hasModelTurn: true, configPath: windowsConfig },
  { name: 'windows-escalation-approved', hasModelTurn: true, configPath: windowsConfig },
  { name: 'windows-escalation-rejected', hasModelTurn: true, configPath: windowsConfig },
  { name: 'windows-image-compaction', hasModelTurn: true, configPath: join(corpusDir, 'windows-image-compaction', 'cordis.yml') },
  {
    name: 'image-compaction',
    hasModelTurn: true,
    configPath: join(corpusDir, 'image-compaction', 'cordis.yml'),
  },
] as const

function localScenarioSource(source: string | undefined): string | undefined {
  return source?.includes('/') === false ? source : undefined
}

const scenarios: Scenario[] = controllerCases.map((controller) => {
  const manifestPath = join(corpusDir, controller.name, 'snapshot.yml')
  const manifest = parseSnapshotManifest(readFileSync(manifestPath, 'utf8'), manifestPath)
  if (manifest.recording === undefined || manifest.header === undefined) {
    throw new Error(`${controller.name}: ACP snapshot manifest lacks recording or header metadata`)
  }
  const systemPromptSource = localScenarioSource(manifest.header.systemPromptSource)
  const toolSchemasSource = localScenarioSource(manifest.header.toolSchemasSource)
  return {
    ...controller,
    recorded: manifest.recording === 'live',
    ...(manifest.sessionFormat === undefined ? {} : { sessionFormat: manifest.sessionFormat }),
    ...(manifest.replay?.override === true ? { overridden: true } : {}),
    ...(manifest.header.pin === true ? { pinsHeader: true } : {}),
    ...(manifest.header.changes === undefined ? {} : { expectedHeaderChanges: manifest.header.changes }),
    ...(manifest.header.promptChanges === undefined ? {} : { expectedPromptChanges: manifest.header.promptChanges }),
    headerClass: manifest.header.class,
    ...(systemPromptSource === undefined ? {} : { systemPromptSource }),
    ...(toolSchemasSource === undefined ? {} : { toolSchemasSource }),
    ...(manifest.platform === 'posix' ? { posixOnly: true } : {}),
    ...(manifest.platform === 'win32' ? { windowsOnly: true } : {}),
    ...(manifest.platform === 'pwsh' ? { pwshOnly: true } : {}),
    ...(controller.configPath === undefined ? {} : { configPath: controller.configPath }),
    ...manifest.permission === undefined && manifest.environment === undefined
      ? {}
      : {
          env: {
            ...manifest.environment,
            ...(manifest.permission === undefined ? {} : { DSH_PERMISSION_MODE: manifest.permission }),
          },
        },
  }
})

defineAcpSnapshotSuite({
  agent: {
    binScript: fileURLToPath(new URL('../../apps/cli/src/bin.ts', import.meta.url)),
    configPath: fileURLToPath(new URL('./escalation-approved/cordis.yml', import.meta.url)),
    profile: 'acp',
    tsconfigPath: fileURLToPath(new URL('../../tsconfig.json', import.meta.url)),
  },
  snapshotsDir: corpusDir,
  scenarios,
  mode: snapshotMode(process.env.DSH_SNAPSHOT),
})

/** Read the authored native Windows evidence that replay must preserve. */
function windowsFixture(name: string): { type: string; data: Record<string, unknown> }[] {
  const dir = join(corpusDir, name)
  const [parent] = sessionFixtureNames(readdirSync(dir))
  if (parent === undefined) throw new Error(`${name} has no parent Session fixture`)
  return readFileSync(join(dir, parent), 'utf8')
    .trimEnd().split('\n').map(line => JSON.parse(line) as { type: string; data: Record<string, unknown> })
}

describe('Windows ACP fixture behavior', () => {
  it('runs an approved PowerShell command and rejects a denied one', () => {
    const approved = windowsFixture('windows-escalation-approved')
    expect(approved.find(row => row.type === 'tool/call')).toMatchObject({ data: { name: 'pwsh' } })
    expect(approved.find(row => row.type === 'approval/decided')).toMatchObject({ data: { outcome: 'allowed-once' } })
    expect(approved.find(row => row.type === 'tool/result')).toMatchObject({ data: { message: {
      isError: false, content: [{ type: 'text', text: 'escalated\r\n' }],
    } } })

    const rejected = windowsFixture('windows-escalation-rejected')
    expect(rejected.find(row => row.type === 'tool/call')).toMatchObject({ data: { name: 'pwsh' } })
    expect(rejected.find(row => row.type === 'approval/decided')).toMatchObject({ data: { outcome: 'rejected' } })
    expect(rejected.find(row => row.type === 'tool/result')).toMatchObject({ data: { message: { isError: true } } })
    expect(rejected.filter(row => row.type === 'job/registered')).toHaveLength(0)
  })

  it('records cancellation and image compaction', () => {
    const cancelled = windowsFixture('windows-cancel')
    expect(cancelled.find(row => row.type === 'turn/end')).toMatchObject({ data: { reason: { kind: 'aborted' } } })
    const image = windowsFixture('windows-image-compaction')
    expect(image.filter(row => row.type === 'image/offload')).toHaveLength(1)
    expect(image.filter(row => row.type === 'compaction/summary')).toHaveLength(1)
    expect(image.filter(row => row.type === 'compaction/end')).toHaveLength(1)
  })
})
