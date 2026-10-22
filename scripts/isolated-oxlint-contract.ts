/**
 * The oxlint executable contract writes probe files into directories that
 * tsconfig.host.json includes. An aggregate that also runs the Host aggregate
 * check (`tsc -p tsconfig.host.json`) therefore runs the contract in a gate of
 * its own, ordered before that check, and sets this env on its general test
 * gate so the spec does not run a second time beside the check.
 */

/** Repository-relative path of the spec, usable as a Vitest filter and exclude glob. */
export const OXLINT_CONTRACT_SPEC = 'scripts/oxlint-contract.spec.ts'

/**
 * Set to `1` on a test gate that must not run the contract; vitest.config.ts
 * then drops the spec from every project. CLI `--exclude` cannot express this:
 * it does not reach per-project include resolution.
 */
export const OXLINT_CONTRACT_ISOLATED_ENV = 'DSH_OXLINT_CONTRACT_ISOLATED'
