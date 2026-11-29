import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readProductionScope, materializeProduction, SCOPE_PATH } from './production-scope.mjs';
import { productionTests } from './production-scope-tests.mjs';
import { loadProdSchemaContext, checkProdSchemaMode } from './check-prod-schema-mode.mjs';
const root = resolve(import.meta.dirname, '..');
const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(),'kc-scope-fixture-'));
  cpSync(join(root,'supabase'),join(dir,'supabase'),{recursive:true});
  return dir;
};
const mutate = (r, f) => { const p=join(r,SCOPE_PATH);const d=JSON.parse(readFileSync(p));f(d);writeFileSync(p,JSON.stringify(d)); };
test('committed scope classifies exact bytes and keeps history plus only launch SQL',()=>{
  const s=readProductionScope(root);
  assert.equal(s.production.length,81);
  assert.deepEqual(s.production.filter(n=>n.slice(0,4)>'0093'),['0094_verified_edge_caller.sql','0097_post_read_visibility_gate.sql']);
  assert.equal(checkProdSchemaMode(loadProdSchemaContext({root,env:{KC_PROD_SCHEMA_MODE:'baseline'}})).ok,true);
  assert.equal(checkProdSchemaMode(loadProdSchemaContext({root,env:{}})).ok,false);
});
test('unknown/missing/changed migration or missing scope fails closed',()=>{
  for(const change of [
    r=>writeFileSync(join(r,'supabase/migrations/9999_unknown.sql'),'select 1;'),
    r=>rmSync(join(r,'supabase/migrations/0098_deleted_user_keeps_counterpart_records.sql')),
    r=>writeFileSync(join(r,'supabase/migrations/0001_baseline.sql'),'changed'),
    r=>rmSync(join(r,SCOPE_PATH)),
    r=>mutate(r,s=>s.migrations['0001_baseline.sql'].disposition='deferred'),
    r=>mutate(r,s=>s.project='wrong'),
    r=>mutate(r,s=>s.function_overlays['../../outside']={source:'../outside',sha256:'x'}),
    r=>writeFileSync(join(r,'supabase/release/production-functions/purge-deleted-accounts/handler.ts'),'changed'),
  ]) {const r=fixture();try{change(r);assert.throws(()=>readProductionScope(r));assert.throws(()=>loadProdSchemaContext({root:r,env:{KC_PROD_SCHEMA_MODE:'baseline'}}));}finally{rmSync(r,{recursive:true,force:true});}}
});
test('staged CLI inputs contain exact production migrations and preserved handlers, DEV untouched',()=>{
  const d=join(mkdtempSync(join(tmpdir(),'kc-scope-output-')),'stage');
  try {
    materializeProduction({root,output:d});
    const s=readProductionScope(root);
    for(const [name,e]of Object.entries(s.migrations))assert.equal(existsSync(join(d,'supabase/migrations',name)),e.disposition==='production');
    assert.equal(readFileSync(join(d,'supabase/functions/purge-deleted-accounts/handler.ts'),'utf8').includes('sweepDueIntents'),false);
    assert.equal(readFileSync(join(d,'supabase/functions/reconcile-storage-orphans/handler.ts'),'utf8').includes("RECONCILED_BUCKETS = ['post-images']"),true);
    assert.equal(readFileSync(join(root,'supabase/functions/purge-deleted-accounts/handler.ts'),'utf8').includes('sweepDueIntents'),true);
    assert.throws(()=>materializeProduction({root,output:d}),/already exists/);
    assert.throws(()=>materializeProduction({root,output:root}),/outside/);
  }finally{rmSync(resolve(d,'..'),{recursive:true,force:true});}
});
test('production SQL tests keep visibility and old handoff regressions and assert no deferred effects',()=>{
 const tests=productionTests(root);
 for(const name of ['035_handoffs.sql','071_housing.sql','095_platform.sql','096_jobs.sql','134_post_read_visibility_gate.sql','production-preserves-policy.sql'])assert.ok(tests.some(p=>p.endsWith('/'+name)));
 assert.ok(!tests.some(p=>p.endsWith('/136_deleted_user_keeps_counterpart_records.sql')));
});
test('frozen dry-run and schema/store selection share the exact production scope',async()=>{
 const { RELEASE_PLAN }=await import('./release/prod-dryrun-plan.mjs');
 const s=readProductionScope(root);
 assert.deepEqual(RELEASE_PLAN.productionFiles,s.production);
 assert.deepEqual(RELEASE_PLAN.pending,s.production.filter(n=>!RELEASE_PLAN.ledger.includes(n.slice(0,4))));
 assert.deepEqual(RELEASE_PLAN.ledger,s.production.filter(n=>n.slice(0,4)<='0093').map(n=>n.slice(0,4)));
 const { createHash }=await import('node:crypto');
 assert.equal(RELEASE_PLAN.manifestSha256,createHash('sha256').update(readFileSync(join(root,SCOPE_PATH))).digest('hex'));
});

test('production pending count uses the scoped versions, not every DEV migration',()=>{
 const { spawnSync } = process.getBuiltinModule('node:child_process');
 const rows=readProductionScope(root).production.filter(n=>n.slice(0,4)<='0093').map(n=>' '+n.slice(0,4)+' | '+n.slice(0,4)+' | ').join('\n');
 const result=spawnSync(process.execPath,['scripts/check-migration-drift.mjs','--count-pending'],{cwd:root,input:' Local | Remote | Time (UTC)\n'+rows,encoding:'utf8',env:{...process.env,TARGET:'prod',GITHUB_OUTPUT:''}});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/pending=2/);assert.match(result.stdout,/fresh=false/);
});

test('79-version compatibility assessment retains old scheduler assertions without selecting a rollout',()=>{
 const t=productionTests(root,true);
 assert.ok(t.some(p=>p.endsWith('/compatibility79/096_jobs.sql')));
 assert.ok(!t.some(p=>p.endsWith('/134_post_read_visibility_gate.sql')));
 assert.equal(readProductionScope(root).production.length,81);
});

test('pending count rejects an unknown deployment target',()=>{
 const {spawnSync}=process.getBuiltinModule('node:child_process');
 const r=spawnSync(process.execPath,['scripts/check-migration-drift.mjs','--count-pending'],{cwd:root,input:' Local | Remote | Time (UTC)\n',encoding:'utf8',env:{...process.env,TARGET:'production',GITHUB_OUTPUT:''}});
 assert.notEqual(r.status,0);assert.match(r.stderr,/Unknown migration target/);
});

test('80-version assessment keeps verified caller assertions and the full no-args seed path',()=>{
 const t=productionTests(root,false,true);
 assert.ok(t.some(p=>p.endsWith('/supabase/tests/096_jobs.sql')));
 assert.ok(!t.some(p=>p.endsWith('/134_post_read_visibility_gate.sql')));
 const ci=readFileSync(join(root,'.github/workflows/ci-backend.yml'),'utf8');
 assert.match(ci,/BASELINE_COMPATIBILITY_80=true/);
 assert.ok(!ci.includes('scripts/run-baseline-tests.sh "${tests[@]}"'));
});
