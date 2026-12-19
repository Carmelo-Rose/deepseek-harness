/**
 * Plugin configuration for the 1688 → Dewu sourcing tools, and its resolution
 * into the fully-defaulted form every orchestration module consumes.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/config
 */

import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import { Config as DewuBridgeConfig, resolveConfig as resolveDewuBridgeConfig } from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'
import type { Config as DewuBridgeConfigType, ResolvedConfig as ResolvedDewuBridgeConfig } from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'

/** Plugin config for `alibaba_catalog` and `dewu_sourcing_run`. */
export interface Config {
  /** Root of the ali-bridge checkout containing catalog.mjs; also the child cwd. */
  aliBridgeRoot?: string
  /** Node executable used to run catalog.mjs; a bare PATH name or an absolute path. */
  node?: string
  /** Chrome DevTools Protocol endpoint of the human-logged-in browser, forwarded to catalog.mjs. */
  cdpEndpoint?: string
  /**
   * When true, a catalog call that finds CDP down launches `chromeStartCmd`
   * (default `start-chrome-1688.cmd` under `aliBridgeRoot`) and waits for the
   * endpoint before spawning catalog.mjs.
   */
  autoStartChrome?: boolean
  /** Absolute path of the CDP Chrome starter; empty uses `aliBridgeRoot/start-chrome-1688.cmd`. */
  chromeStartCmd?: string
  /**
   * Windows scheduled task that runs the starter on the logged-in desktop
   * (created with `/RU <user> /IT`). Set it when the Host runs in session 0;
   * empty spawns the starter directly, which session 0 refuses.
   */
  chromeStartTask?: string
  /** How long to wait for CDP after an auto-start attempt, in milliseconds. */
  cdpReadyTimeoutMs?: number
  /** dewu-bridge settings reused verbatim for every per-offer Dewu image search. */
  dewu?: DewuBridgeConfigType
  /**
   * adb serials to screen in parallel, one worker per phone. Empty means a
   * single worker that omits `--serial` (bridge.py's first online device).
   */
  devices?: string[]
  /**
   * How many *other* phones must also find no match before an offer counts
   * as 无同款. Dewu's image search returns different results per phone and
   * per search, so one empty-handed search is not proof. Capped at
   * `devices.length - 1`; a single phone never rechecks.
   */
  qualifiedRechecks?: number
  /** Ark vision model that decides whether a Dewu result is the same product. */
  judgeModel?: string
  /** Environment variable holding the Ark API key. */
  judgeApiKeyEnv?: string
  /** OpenAI-compatible Ark base URL. */
  judgeBaseUrl?: string
  /** Per-offer judgement request budget in milliseconds. */
  judgeTimeoutMs?: number
  /**
   * `reasoning_effort` for a thinking judge model; empty sends none. `low`
   * bounds doubao-seed's thinking to seconds without changing its verdicts.
   */
  judgeReasoningEffort?: string
  /** Total judge request attempts per offer; a timeout, transport error, 429, or 5xx is retried. */
  judgeAttempts?: number
  /** Offers screened per run when the call omits `limit`. */
  defaultLimit?: number
  /** Base delay between two Dewu searches; the run jitters it by ±40% to avoid a fixed cadence. */
  searchGapMs?: number
  /** Whole-call budget for one catalog.mjs run, in milliseconds. */
  catalogTimeoutMs?: number
  /** Whole-call budget attached to `alibaba_catalog`, in milliseconds. */
  timeoutMs?: number
  /** Directory holding the `dewu-sourcing/<slug>` report trees. Defaults to the Host process working directory. */
  reportRoot?: string
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  aliBridgeRoot: z.string().default('D:\\hyk_sort\\workspace\\ali-bridge').description('ali-bridge checkout root; child cwd for catalog.mjs.'),
  node: z.string().default('node').description('Node executable that runs catalog.mjs (bare PATH name or absolute path).'),
  cdpEndpoint: z.string().default('http://127.0.0.1:9222').description('CDP endpoint of the human-logged-in Chrome that catalog.mjs attaches to.'),
  autoStartChrome: z.boolean().default(true).description('Launch start-chrome-1688.cmd when CDP is down before running catalog.mjs.'),
  chromeStartCmd: z.string().default('').description('Absolute CDP Chrome starter path; empty uses aliBridgeRoot/start-chrome-1688.cmd.'),
  chromeStartTask: z.string().default('').description('Interactive scheduled task that runs the starter on the desktop; required when the Host runs in session 0.'),
  cdpReadyTimeoutMs: z.number().default(30_000).description('Wait budget for CDP after an auto-start attempt, in milliseconds.'),
  dewu: DewuBridgeConfig.description('dewu-bridge settings reused for every per-offer Dewu image search.'),
  devices: z.array(z.string()).default([]).description('adb serials to screen in parallel; empty uses the first online device.'),
  qualifiedRechecks: z.number().default(1).description('Other phones that must also find no match before an offer counts as qualified; capped at devices - 1.'),
  judgeModel: z.string().default('deepseek-flash').description('Vision model deciding same-product identity.'),
  judgeApiKeyEnv: z.string().default('DEEPSEEK_API_KEY').description('Environment variable holding the judge API key.'),
  judgeBaseUrl: z.string().default('https://api.deepseek.com').description('OpenAI-compatible judge base URL.'),
  judgeTimeoutMs: z.number().default(30_000).description('Per-offer judgement request budget in milliseconds.'),
  judgeReasoningEffort: z.string().default('').description('reasoning_effort for a thinking judge model; empty sends none.'),
  judgeAttempts: z.number().default(2).description('Total judge request attempts per offer; timeouts, transport errors, 429 and 5xx are retried.'),
  defaultLimit: z.number().default(3).description('Offers screened per run when the call omits limit.'),
  searchGapMs: z.number().default(5_000).description('Base delay between two Dewu searches; jittered by ±40%.'),
  catalogTimeoutMs: z.number().default(180_000).description('Whole-call budget for one catalog.mjs run, in milliseconds.'),
  timeoutMs: z.number().default(200_000).description('Whole-call budget attached to the alibaba_catalog tool, in milliseconds.'),
  reportRoot: z.string().description('Directory holding the dewu-sourcing/<slug> report trees. Defaults to the Host process working directory.'),
})

/** Config after every default is applied and the nested dewu block is resolved. */
export interface ResolvedSourcingConfig {
  /** Root of the ali-bridge checkout containing catalog.mjs; also the child cwd. */
  readonly aliBridgeRoot: string
  /** Node executable used to run catalog.mjs. */
  readonly node: string
  /** CDP endpoint forwarded to catalog.mjs. */
  readonly cdpEndpoint: string
  /** Whether catalog calls may launch the CDP Chrome starter when the endpoint is down. */
  readonly autoStartChrome: boolean
  /** Absolute CDP Chrome starter path, or empty to use `aliBridgeRoot/start-chrome-1688.cmd`. */
  readonly chromeStartCmd: string
  /** Scheduled task that runs the starter on the desktop, or empty to spawn it directly. */
  readonly chromeStartTask: string
  /** Wait budget for CDP after an auto-start attempt. */
  readonly cdpReadyTimeoutMs: number
  /** dewu-bridge settings with that package's own defaults applied. */
  readonly dewu: ResolvedDewuBridgeConfig
  /** adb serials that each own a screening worker; empty means one default-device worker. */
  readonly devices: readonly string[]
  /** Other phones that must confirm a "no match" before it is recorded. */
  readonly qualifiedRechecks: number
  /** Ark vision model deciding same-product identity. */
  readonly judgeModel: string
  /** Environment variable holding the Ark API key. */
  readonly judgeApiKeyEnv: string
  /** OpenAI-compatible Ark base URL. */
  readonly judgeBaseUrl: string
  /** Per-offer judgement request budget in milliseconds. */
  readonly judgeTimeoutMs: number
  /** `reasoning_effort` for the judge, or empty to send none. */
  readonly judgeReasoningEffort: string
  /** Total judge request attempts per offer. */
  readonly judgeAttempts: number
  /** Offers screened per run when the call omits `limit`. */
  readonly defaultLimit: number
  /** Base delay between two Dewu searches. */
  readonly searchGapMs: number
  /** Whole-call budget for one catalog.mjs run. */
  readonly catalogTimeoutMs: number
  /** Whole-call budget attached to `alibaba_catalog`. */
  readonly timeoutMs: number
  /** Directory holding the `dewu-sourcing/<slug>` report trees. */
  readonly reportRoot: string
}

/**
 * Trim, reject blanks, and reject duplicate adb serials.
 * @param raw - configured serial list, possibly undefined.
 * @returns the unique serials, empty when the deployment uses the default device.
 * @throws when an entry is blank or a serial appears twice.
 */
export function resolveDeviceSerials(raw: readonly string[] | undefined): readonly string[] {
  const list = (raw ?? []).map(entry => entry.trim())
  if (list.some(entry => entry.length === 0)) {
    throw /* plain-error: resolveDeviceSerials throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('tool-dewu-sourcing: devices entries must be non-empty adb serials')
  }
  const seen = new Set<string>()
  for (const serial of list) {
    if (seen.has(serial)) {
      throw /* plain-error: resolveDeviceSerials throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`tool-dewu-sourcing: duplicate device serial ${JSON.stringify(serial)}`)
    }
    seen.add(serial)
  }
  return list
}

/**
 * Resolve the post-default config: fill `reportRoot` from the Host process
 * working directory and delegate the nested dewu block to the bridge package
 * that owns those defaults.
 * @param config - plugin configuration with schemastery defaults applied.
 * @param cwd - Host process working directory used when `reportRoot` is unset.
 * @returns the fully resolved configuration.
 */
export function resolveSourcingConfig(config: Config, cwd: string): ResolvedSourcingConfig {
  const reportRoot = config.reportRoot
  return {
    aliBridgeRoot: config.aliBridgeRoot ?? 'D:\\hyk_sort\\workspace\\ali-bridge',
    node: config.node ?? 'node',
    cdpEndpoint: config.cdpEndpoint ?? 'http://127.0.0.1:9222',
    autoStartChrome: config.autoStartChrome ?? true,
    chromeStartCmd: config.chromeStartCmd?.trim() ?? '',
    chromeStartTask: config.chromeStartTask?.trim() ?? '',
    cdpReadyTimeoutMs: config.cdpReadyTimeoutMs ?? 30_000,
    dewu: resolveDewuBridgeConfig(config.dewu ?? {}),
    devices: resolveDeviceSerials(config.devices),
    qualifiedRechecks: config.qualifiedRechecks ?? 1,
    judgeModel: config.judgeModel ?? 'deepseek-flash',
    judgeApiKeyEnv: config.judgeApiKeyEnv ?? 'DEEPSEEK_API_KEY',
    judgeBaseUrl: config.judgeBaseUrl ?? 'https://api.deepseek.com',
    judgeTimeoutMs: config.judgeTimeoutMs ?? 30_000,
    judgeReasoningEffort: config.judgeReasoningEffort?.trim() ?? '',
    judgeAttempts: config.judgeAttempts ?? 2,
    defaultLimit: config.defaultLimit ?? 3,
    searchGapMs: config.searchGapMs ?? 5_000,
    catalogTimeoutMs: config.catalogTimeoutMs ?? 180_000,
    timeoutMs: config.timeoutMs ?? 200_000,
    reportRoot: reportRoot !== undefined && reportRoot.trim().length > 0 ? reportRoot : cwd,
  }
}
