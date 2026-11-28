import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { main } from './asc-auto-candidate.mjs';
import { readUploadProof } from './asc-upload-proof.mjs';
import { createHash } from 'node:crypto';
const source = 'a'.repeat(40);
const record = { upload_run_id: 7, source_sha: source, build_number: '50' };
const job = () => ({ id: 8, name: 'Record exact PROD iOS upload', status: 'completed', conclusion: 'success', steps: [{ name: 'Record exact uploaded candidate', status: 'completed', conclusion: 'success' }] });
const proof = () => ({ source_sha: source, build_number: '50', backend: 'prod' });
const line = () => `2026-11-28T20:00:00.000Z KC_PROD_IOS_CANDIDATE=${JSON.stringify(proof())}\n`;
function mock({ jobs = [job()], log = line(), status = 200, total = jobs.length, logStatus = 200 } = {}) {
  return async url => ({ ok: (url.endsWith('/logs') ? logStatus : status) === 200, status: url.endsWith('/logs') ? logStatus : status, json: async () => ({ jobs, total_count: total }), text: async () => log });
}
test('exact successful iOS proof is independent of Android failure', async () => {
  assert.deepEqual(await readUploadProof(record, {}, mock({ jobs: [job(), { name: 'Android', conclusion: 'failure' }] })), proof());
});
for (const [name, options] of [
  ['missing job', { jobs: [] }], ['duplicate jobs', { jobs: [job(), job()] }],
  ['failed job', { jobs: [{ ...job(), conclusion: 'failure' }] }],
  ['skipped job', { jobs: [{ ...job(), conclusion: 'skipped' }] }],
  ['failed proof step', { jobs: [{ ...job(), steps: [] }] }],
  ['missing marker', { log: '' }], ['echo is not proof', { log: 'node -e console.log("KC_PROD_IOS_CANDIDATE={}")' }],
  ['duplicate markers', { log: line() + line() }], ['malformed marker', { log: 'KC_PROD_IOS_CANDIDATE={broken}\n' }],
  ['wrong source', { log: line().replace(source, 'b'.repeat(40)) }],
  ['wrong build', { log: line().replace('"50"', '"49"') }], ['DEV backend', { log: line().replace('"prod"', '"dev"') }],
  ['API unavailable', { status: 403 }], ['log unavailable', { logStatus: 404 }], ['oversized log', { log: 'x'.repeat(1048577) }],
  ['incomplete jobs', { jobs: [], total: 2 }], ['invalid total', { total: -1 }],
]) test(`${name} fails closed`, async () => { await assert.rejects(readUploadProof(record, {}, mock(options))); });
test('entrypoint fetches proof before qualification output', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kc-asc-entry-')); const old = process.cwd();
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  try {
    git('init'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
    writeFileSync(join(dir, 'base'), 'base'); git('add', '.'); git('commit', '-m', 'base');
    const sha = git('rev-parse', 'HEAD').toString().trim();
    mkdirSync(join(dir, 'docs/release'), { recursive: true }); mkdirSync(join(dir, 'docs/store'), { recursive: true });
    writeFileSync(join(dir, 'docs/store/app-review-notes.md'), 'fixture notes');
    const r = { ...record, source_sha: sha, backend: 'prod', release_type: 'MANUAL', version: '1.9.400', notes_sha256: createHash('sha256').update('fixture notes').digest('hex'),
      acceptance: { guest: true, media_denial: true, notification_consent: true, production_signed_binary: true },
      evidence: [{ kind: 'reviewed-device-candidate', method: 'human-device', reviewed_by: 'fixture', device: 'fixture-phone', os: 'fixture-os', checked_at: '2026-11-28T20:00:00Z', evidence_url: 'https://example.invalid/private', checks: ['notification_consent_delivery'], source_sha: sha, version: '1.9.400', build_number: '50' }] };
    writeFileSync(join(dir, 'docs/release/asc-qualified-candidate.json'), JSON.stringify(r)); git('add', '.'); git('commit', '-m', 'qualification fixture');
    const head = git('rev-parse', 'HEAD').toString().trim(); const calls = [];
    const fetcher = async url => {
      calls.push(url);
      const data = url.endsWith('/branches/main') ? { commit: { sha: head } } : url.endsWith('/actions/runs/7') ? { id: 7, status: 'completed', path: '.github/workflows/prod-store-build.yml', repository: { full_name: 'KarmaCummunity/KC' } } : { jobs: [job()], total_count: 1 };
      return { ok: true, status: 200, json: async () => data, text: async () => `KC_PROD_IOS_CANDIDATE=${JSON.stringify({ ...proof(), source_sha: sha })}\n` };
    };
    process.chdir(dir);
    await main({ CANDIDATE_COMMIT: head, GITHUB_OUTPUT: join(dir, 'outputs') }, fetcher);
    assert.match(readFileSync(join(dir, 'outputs'), 'utf8'), /build_number=50/);
    assert(calls.some(url => url.endsWith('/actions/jobs/8/logs')));
  } finally { process.chdir(old); rmSync(dir, { recursive: true, force: true }); }
});
