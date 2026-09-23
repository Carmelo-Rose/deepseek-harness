import { defineConfig } from 'tsdown'

/** Publish independent tool and read-only database entries. */
export default defineConfig(['index', 'db'].map(name => ({
  entry: [`lib/types/${name}.js`],
  outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024',
  fixedExtension: false, dts: false, clean: false,
})))
