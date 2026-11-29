// Production runs the existing SQL suite except tests whose sole subject is an explicitly
// deferred feature. These are named, not a numeric cutoff: every new test runs by default.
import { readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const DEFERRED_TESTS = {
  '134_api_database_role.sql': '0096 API role',
  '134_storage_deletion_intents.sql': '0095 storage re-sweeps',
  '135_avatar_orphan_reconciliation.sql': '0099 avatar cleanup',
  '136_deleted_user_keeps_counterpart_records.sql': '0098 retention policy',
  '137_native_evidence_isolation.sql': '0101 DEV evidence isolation',
  '137_restore_does_not_resurrect_cancelled_handoffs.sql': '0098 immediate handoff cancellation',
  '138_private_post_uploads.sql': '0100 private upload bucket',
};
export const PREVIOUS_POLICY_TESTS = new Set(['035_handoffs.sql','071_housing.sql','072_events.sql','073_food_knowledge.sql','095_platform.sql']);
export function productionTests(root = resolve(import.meta.dirname, '..'), compatibility79 = false, compatibility80 = false) {
  return readdirSync(join(root, 'supabase/tests')).filter(n => n.endsWith('.sql') && !Object.hasOwn(DEFERRED_TESTS,n) && !((compatibility79 || compatibility80) && n === '134_post_read_visibility_gate.sql')).sort().map(n => join(root, compatibility79 && n === '096_jobs.sql' ? 'supabase/release/tests/compatibility79' : PREVIOUS_POLICY_TESTS.has(n) ? 'supabase/release/tests/previous-policy' : 'supabase/tests',n)).concat(join(root,'supabase/release/tests/production-preserves-policy.sql'));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(productionTests(undefined, process.env.BASELINE_COMPATIBILITY_79 === 'true', process.env.BASELINE_COMPATIBILITY_80 === 'true').join('\n'));
