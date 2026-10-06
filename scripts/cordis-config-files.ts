/** Cordis Loader configuration file discovery. */

import { globSync } from 'node:fs'

/**
 * Return repository-relative Cordis Loader YAML paths under `root`.
 *
 * Translation consistency records are YAML sidecars, never Loader inputs, and
 * a `node_modules` tree — the root one or a nested staged install such as the
 * Python wheel's runtime — holds dependency copies, not repository configuration.
 *
 * @param root Repository root to scan.
 * @returns Sorted repository-relative Loader configuration paths.
 */
export function cordisConfigFiles(root: string): string[] {
  return globSync(['**/*cordis*.yml', '**/*cordis*.yaml'], {
    cwd: root,
    exclude: ['.claude/**', 'node_modules/**', '**/node_modules/**', 'vendor/**', '**/*.i18n.yaml'],
  }).sort()
}
