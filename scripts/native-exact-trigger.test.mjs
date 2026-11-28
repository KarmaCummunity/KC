import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const y = readFileSync('.github/workflows/native-exact-acceptance.yml','utf8');
// A deliberately created operator ref is the only non-manual trigger. Updating
// that ref, normal DEV pushes, PRs and schedules cannot start a simulator.
export function permitsPush(event, ref, created) {
 return event === 'push' && created === true && ref === 'refs/heads/execution/native-exact-20261128-02cf8dc3';
}
test('operator push is one-shot on exact execution ref creation',()=>{
 assert.match(y,/branches: \[execution\/native-exact-20261128-02cf8dc3\]/);
 assert.match(y,/github.event.created == true/);
 assert.match(y,/github.ref == 'refs\/heads\/execution\/native-exact-20261128-02cf8dc3'/);
 assert.ok(permitsPush('push','refs/heads/execution/native-exact-20261128-02cf8dc3',true));
 for(const ref of ['refs/heads/dev','refs/heads/main','refs/heads/execution/native-exact-other']) assert.equal(permitsPush('push',ref,true),false);
 assert.equal(permitsPush('push','refs/heads/execution/native-exact-20261128-02cf8dc3',false),false);
 assert.doesNotMatch(y,/pull_request:|schedule:|repository_dispatch:|workflow_run:/);
});
test('one-shot trigger preserves immutable source and private resource gates',()=>{
 assert.match(y,/CANDIDATE_SHA: 02cf8dc342de36ad8e229f6537d5ea10c0a0dfc0/);
 assert.match(y,/timeout-minutes: 90/);
 assert.match(y,/cancel-in-progress: false/);
 assert.match(y,/vars.KC_NATIVE_EVIDENCE_CERTIFICATE/);
 assert.match(y,/native-exact-private-upload.mjs preflight/);
 assert.match(y,/steps.encrypted_evidence.outcome == 'success'/);
 assert.doesNotMatch(y,/actions\/upload-artifact|continue-on-error/);
 assert.equal((y.match(/secrets.KC_NATIVE_UPLOAD_CAPABILITY/g)??[]).length,2);
});
