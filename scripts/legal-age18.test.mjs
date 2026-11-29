import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {age18Plan} from './legal/age18-correction.mjs';
const body='draft\nהשירות מיועד לבני 13 ומעלה.\nOther deletion/location text unchanged';
const hash=s=>createHash('sha256').update(s).digest('hex');
const rows=()=>['privacy','terms'].map(doc_type=>({doc_type,version:1,current_version:1,language:'he',body_md:body,content_hash:hash(body)}));
test('age-only plan changes no unrelated text and does not publish',()=>{
 const p=age18Plan(rows());for(const r of p){assert.equal(r.version,2);assert.equal(r.body_md.replace('18','13'),body);assert.equal(r.content_hash,hash(r.body_md));}

});
test('age plan rejects drift, duplicate docs, wrong current pointer and ambiguous text',()=>{
 for(const edit of [r=>r.pop(),r=>r[1].doc_type='privacy',r=>r[0].current_version=2,r=>r[0].content_hash='0'.repeat(64),r=>{r[0].body_md=body+body;r[0].content_hash=hash(r[0].body_md);}]){const r=rows();edit(r);assert.throws(()=>age18Plan(r));}
});
test('existing launch surfaces and enforcement stay18+',()=>{
 for(const path of ['terms.html','privacy.html','child-safety.html'])assert.match(readFileSync(new URL('../app/apps/mobile/public/'+path,import.meta.url),'utf8'),/18/);
 assert.match(readFileSync(new URL('../app/packages/domain/src/dateOfBirth.ts',import.meta.url),'utf8'),/MIN_AGE_YEARS = 18/);
 assert.match(readFileSync(new URL('../app/apps/mobile/src/components/legal/legalConsentRules.ts',import.meta.url),'utf8'),/MIN_SIGNUP_AGE = 18/);
 assert.match(readFileSync(new URL('../supabase/tests/011_identity_extras.sql',import.meta.url),'utf8'),/a member under 18 is rejected/);
});
