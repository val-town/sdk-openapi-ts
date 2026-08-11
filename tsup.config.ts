import { defineConfig } from 'tsup';

// Builds the SDK (including the openapi-ts generated code) into dist/ as
// dual ESM + CJS with bundled type declarations.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'node20',
  // The generated code references browser globals (Request/Response/Headers);
  // do not bundle platform shims.
  platform: 'neutral',
  treeshake: true,
  outDir: 'dist',
});