#!/usr/bin/env node
// Explicit, byte-bound production inputs. No network, credentials or apply path.
import { readFileSync, readdirSync, existsSync, mkdirSync, cpSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
export const SCOPE_PATH = 'supabase/release/production-scope.json';
const ROOT = resolve(import.meta.dirname, '..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(`Production scope: ${message}`); };
const safeName = value => typeof value === 'string' && /^[a-zA-Z0-9_./-]+$/.test(value) && !value.startsWith('/') && !value.split('/').includes('..');
export function readProductionScope(root = ROOT) {
  const scope = JSON.parse(readFileSync(join(root, SCOPE_PATH), 'utf8'));
  if (scope.schema !== 1 || scope.project !== 'kdqtbdbzwvlugkhonexg') fail('wrong schema or project');
  const names = readdirSync(join(root, 'supabase/migrations')).filter(n => n.endsWith('.sql')).sort();
  if (JSON.stringify(names) !== JSON.stringify(Object.keys(scope.migrations).sort())) fail('unclassified or missing migration');
  const production = [];
  for (const name of names) {
    const entry = scope.migrations[name];
    if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name) || !['production', 'deferred'].includes(entry.disposition) || !entry.reason?.trim()) fail('invalid migration classification');
    if (hash(readFileSync(join(root, 'supabase/migrations', name))) !== entry.sha256) fail(`migration bytes changed: ${name}`);
    if (name.slice(0, 4) <= '0093' && entry.disposition !== 'production') fail('historical production migration omitted');
    if (entry.disposition === 'production') production.push(name);
  }
  if (production.length < 79) fail('historical production history incomplete');
  if (!scope.base_release?.match(/^[a-f0-9]{40}$/)) fail('base release missing');
  const versions = names.map(n => n.slice(0, 4));
  if (new Set(versions).size !== versions.length) fail('duplicate migration version');
  for (const [destination, entry] of Object.entries(scope.function_overlays)) {
    if (!safeName(destination) || !safeName(entry.source) || !entry.source.startsWith('supabase/release/production-functions/')) fail('unsafe function overlay path');
    if (hash(readFileSync(join(root, entry.source))) !== entry.sha256) fail(`function overlay bytes changed: ${destination}`);
  }
  for (const required of ['purge-deleted-accounts/handler.ts', 'purge-deleted-accounts/index.ts', 'reconcile-storage-orphans/handler.ts']) {
    if (!scope.function_overlays[required]) fail(`missing preserved handler: ${required}`);
  }
  return { ...scope, production };
}
export function materializeProduction({ root = ROOT, output }) {
  const scope = readProductionScope(root);
  const destination = resolve(output ?? '');
  if (!output || destination === resolve(root) || relative(resolve(root), destination).split('/')[0] !== '..') fail('output must be outside source tree');
  if (existsSync(destination)) fail('output already exists');
  mkdirSync(destination, { recursive: true });
  cpSync(join(root, 'supabase'), join(destination, 'supabase'), { recursive: true });
  rmSync(join(destination, 'supabase/migrations'), { recursive: true });
  mkdirSync(join(destination, 'supabase/migrations'));
  for (const name of scope.production) cpSync(join(root, 'supabase/migrations', name), join(destination, 'supabase/migrations', name));
  for (const [target, entry] of Object.entries(scope.function_overlays)) cpSync(join(root, entry.source), join(destination, 'supabase/functions', target));
  writeFileSync(join(destination, 'production-inputs.json'), JSON.stringify({ scope: hash(readFileSync(join(root, SCOPE_PATH))), migrations: scope.production }));
  return destination;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, output, ...rest] = process.argv.slice(2);
  if (rest.length || !['check', 'materialize'].includes(action) || (action === 'check' && output)) fail('invalid arguments');
  if (action === 'materialize') console.log(materializeProduction({ output }));
  else console.log(`Production scope verified: ${readProductionScope().production.length} migrations`);
}
