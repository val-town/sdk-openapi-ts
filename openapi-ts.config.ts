// Configuration for @hey-api/openapi-ts (Hey API).
//
// The spec at `openapi.gen.json` is produced by `scripts/transform-spec.mjs`,
// which rewrites the raw operationIds into dotted paths that mirror the
// resource tree of the original Stainless-generated SDK (see README.md).
//
// Generating:
//   npm run spec:fetch   # download https://api.val.town/openapi.json
//   npm run spec:transform
//   npm run generate     # this file
import { defineConfig } from '@hey-api/openapi-ts';

export default defineConfig({
  input: 'openapi.gen.json',
  output: 'src/client',
  plugins: [
    {
      name: '@hey-api/typescript',
    },
    {
      name: '@hey-api/sdk',
      // Generate a class-based client (ValTown) with one class per nesting
      // segment derived from the dotted operationIds, so the resulting
      // call style matches the original SDK: client.me.vals.list(...).
      client: true,
      // Make generated method parameter lists flat over
      // { path, query, body } separately, like the original SDK.
      paramsStructure: 'flat',
      responseStyle: 'data',
      operations: {
        strategy: 'single',
        containerName: 'ValTown',
        container: 'class',
        methods: 'instance',
        // Split dotted operationIds (e.g. `me.vals.list`) into nested containers.
        nesting: 'operationId',
        nestingDelimiters: /\./,
      },
    },
    {
      name: '@hey-api/client-fetch',
      baseUrl: 'https://api.val.town',
      // Throw on non-2xx responses and return only parsed data, matching the
      // promise semantics of the original SDK.
      throwOnError: true,
      responseStyle: 'data',
    },
  ],
});