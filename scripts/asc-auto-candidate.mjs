#!/usr/bin/env node
// Candidate-bound automatic review submission gate. No ASC write capability here.
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Reject stale, simulated, failed or unrelated evidence before submission credentials are used. */
export function qualifyCandidate({ record, currentNotesHash, sourceOnMain, runs, uploadProof }) {
  const reject = (condition, reason) => { if (!condition) throw new Error(`Automatic submission blocked: ${reason}`); };
  reject(record?.backend === 'prod' && record.release_type === 'MANUAL', 'PROD with MANUAL release required');
  reject(/^[a-f0-9]{40}$/.test(record.source_sha ?? '') && sourceOnMain, 'source must be on main');
  reject(/^\d+\.\d+\.\d+$/.test(record.version ?? '') && /^\d+$/.test(record.build_number ?? ''), 'exact version/build required');
  reject(/^[a-f0-9]{64}$/.test(currentNotesHash ?? '') && record.notes_sha256 === currentNotesHash, 'review notes changed or missing');
  reject(['guest', 'media_denial', 'notification_consent', 'production_signed_binary'].every(k => record.acceptance?.[k] === true), 'native acceptance incomplete');
  reject(Array.isArray(record.evidence) && record.evidence.length > 0, 'evidence missing');
  const upload = runs.find(r => r.id === record.upload_run_id);
  reject(upload?.status === 'completed' && upload.path === '.github/workflows/prod-store-build.yml' && upload.repository?.full_name === 'KarmaCummunity/KC', 'completed PROD upload run required');
  reject(uploadProof?.backend === 'prod' && uploadProof.source_sha === record.source_sha && uploadProof.build_number === record.build_number, 'exact successful iOS upload proof required');
  const exact = record.evidence.find(e => e.kind === 'reviewed-device-candidate' && e.version === record.version && e.build_number === record.build_number && e.source_sha === record.source_sha);
  reject(exact && ['human-device', 'automated-device'].includes(exact.method), 'reviewed device evidence does not match');
  reject(['reviewed_by', 'device', 'os', 'checked_at'].every(k => typeof exact[k] === 'string' && exact[k].trim().length > 0), 'device evidence review metadata missing');
  reject(!Number.isNaN(Date.parse(exact.checked_at)), 'device evidence date invalid');
  reject(typeof exact.evidence_url === 'string' && /^https:\/\//.test(exact.evidence_url), 'private reviewed evidence reference required');
  reject(exact.checks?.includes('notification_consent_delivery'), 'physical notification consent/delivery scope missing');
  return { version: record.version, buildNumber: record.build_number, sourceSha: record.source_sha };
}

/** Read exact successful iOS proof; wrapper/Android results cannot substitute. */
export async function readUploadProof(record, env = process.env, fetchImpl = fetch) {
  if (!Number.isSafeInteger(record.upload_run_id) || record.upload_run_id <= 0) throw new Error('Invalid upload run id');
  const base = 'https://api.github.com/repos/KarmaCummunity/KC';
  const headers = { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' };
  const jobs = [];
  for (let page = 1; page <= 10; page++) {
    const response = await fetchImpl(`${base}/actions/runs/${record.upload_run_id}/jobs?filter=latest&per_page=100&page=${page}`, { headers });
    if (!response.ok) throw new Error(`Upload jobs unavailable: ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.jobs) || !Number.isSafeInteger(data.total_count) || data.total_count < 0) throw new Error('Malformed upload jobs');
    jobs.push(...data.jobs);
    if (jobs.length >= data.total_count) break;
    if (page === 10 || !data.jobs.length) throw new Error('Upload jobs incomplete');
  }
  const matches = jobs.filter(job => job.name === 'Record exact PROD iOS upload');
  if (matches.length !== 1) throw new Error('Exact iOS upload proof job missing or ambiguous');
  const job = matches[0];
  if (!Number.isSafeInteger(job.id) || job.id <= 0 || job.status !== 'completed' || job.conclusion !== 'success' ||
    !job.steps?.some(s => s.name === 'Record exact uploaded candidate' && s.status === 'completed' && s.conclusion === 'success')) throw new Error('iOS upload proof job did not succeed');
  const response = await fetchImpl(`${base}/actions/jobs/${job.id}/logs`, { headers });
  if (!response.ok) throw new Error(`Upload proof log unavailable: ${response.status}`);
  const log = await response.text();
  if (Buffer.byteLength(log) > 1048576) throw new Error('Upload proof log exceeds bound');
  // Anchoring excludes the echoed shell command that contains the marker.
  const rows = [...log.matchAll(/^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?KC_PROD_IOS_CANDIDATE=(\{[^\r\n]+\})\s*$/gm)];
  if (rows.length !== 1) throw new Error('Exact iOS upload marker missing or ambiguous');
  let proof;
  try { proof = JSON.parse(rows[0][1]); } catch { throw new Error('Malformed iOS upload marker'); }
  if (proof.backend !== 'prod' || proof.source_sha !== record.source_sha || proof.build_number !== record.build_number) throw new Error('Uploaded iOS candidate does not match qualification record');
  return proof;
}

export async function main(env = process.env, fetchImpl = fetch) {
  const recordPath = 'docs/release/asc-qualified-candidate.json';
  const changed = execFileSync('git', ['diff', '--name-only', 'HEAD^', 'HEAD'], { encoding: 'utf8' }).trim().split('\n');
  if (!existsSync(recordPath) || !changed.includes(recordPath)) {
    console.log('No new qualification record. Nothing to submit.');
    return;
  }
  const record = JSON.parse(readFileSync('docs/release/asc-qualified-candidate.json', 'utf8'));
  const currentNotesHash = createHash('sha256').update(readFileSync('docs/store/app-review-notes.md')).digest('hex');
  let sourceOnMain = false;
  if (/^[a-f0-9]{40}$/.test(record.source_sha ?? '')) {
    try { execFileSync('git', ['merge-base', '--is-ancestor', record.source_sha, 'HEAD']); sourceOnMain = true; } catch { /* fail closed below */ }
  }
  const branchResponse = await fetchImpl('https://api.github.com/repos/KarmaCummunity/KC/branches/main', { headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}` } });
  if (!branchResponse.ok || (await branchResponse.json()).commit?.sha !== env.CANDIDATE_COMMIT) throw new Error('Candidate qualification commit is not current main');
  const runs = [];
  for (const runId of [record.upload_run_id]) {
    if (!Number.isSafeInteger(runId)) throw new Error('Invalid evidence/upload run id');
    const response = await fetchImpl(`https://api.github.com/repos/KarmaCummunity/KC/actions/runs/${runId}`, {
      headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' },
    });
    if (!response.ok) throw new Error(`Evidence run unavailable: ${response.status}`);
    runs.push(await response.json());
  }
  const uploadProof = await readUploadProof(record, env, fetchImpl);
  const candidate = qualifyCandidate({ record, currentNotesHash, sourceOnMain, runs, uploadProof });
  appendFileSync(env.GITHUB_OUTPUT, `version=${candidate.version}\nbuild_number=${candidate.buildNumber}\nsource_sha=${candidate.sourceSha}\n`);
  console.log('Exact PROD candidate qualification passed. Public release stays MANUAL.');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exit(1); });
