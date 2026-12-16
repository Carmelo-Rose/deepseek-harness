import { defineConfig } from 'tsdown'

/** The worker has its own entry so Node can start it without the Cordis resolver. */
export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] :
  ['index', 'worker'].map(entry => ({
    entry: ['lib/types/' + entry + '.js'],
    outDir: 'lib',
    format: 'esm' as const,
    platform: 'node' as const,
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
  })))
