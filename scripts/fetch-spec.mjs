#!/usr/bin/env node
// Download the published Val Town OpenAPI spec and pin it locally.
//
// The pinned copy (`openapi.json`) is what the SDK is generated from, so the
// generated client is reproducible. CI re-runs this on a schedule to pick up
// API changes.
import { writeFile } from 'node:fs/promises';

const SOURCE_URL = process.env.VAL_TOWN_SPEC_URL ?? 'https://api.val.town/openapi.json';
const DEST = new URL('../openapi.json', import.meta.url);

const res = await fetch(SOURCE_URL);
if (!res.ok) {
  throw new Error(`Failed to fetch spec from ${SOURCE_URL}: ${res.status} ${res.statusText}`);
}
const spec = await res.json();
await writeFile(DEST, JSON.stringify(spec, null, 2) + '\n');
const pathCount = spec.paths ? Object.keys(spec.paths).length : '?';
console.log(`Wrote ${DEST.pathname} (${pathCount} paths, ${spec.info?.version ?? 'no version'})`);