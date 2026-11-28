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
