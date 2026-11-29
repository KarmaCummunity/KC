// Age-only append plan. No network or automatic publication.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const { old: OLD, corrected: NEW } = JSON.parse(readFileSync(new URL('../../docs/legal/age18/clauses.json', import.meta.url), 'utf8'));
export function age18Plan(rows) {
  if (!Array.isArray(rows) || rows.length !== 2) throw Error('Expected exactly privacy and terms');
  const found = new Set();
  return rows.map(row => {
    if (!['privacy','terms'].includes(row.doc_type) || found.has(row.doc_type)) throw Error('Unexpected or duplicate document');
    found.add(row.doc_type);
    if (!Number.isInteger(row.version) || row.version < 1 || row.current_version !== row.version) throw Error('Current pointer mismatch');
    if (typeof row.body_md !== 'string' || row.body_md.split(OLD).length !== 2) throw Error('Expected one exact legacy age clause');
    if (createHash('sha256').update(row.body_md).digest('hex') !== row.content_hash) throw Error('Body hash mismatch');
    const body = row.body_md.replace(OLD,NEW);
    return {doc_type:row.doc_type, expected_version:row.version, expected_hash:row.content_hash, version:row.version+1, language:row.language, body_md:body, content_hash:createHash('sha256').update(body).digest('hex')};
  });
}

// The owner approved no new acceptance prompt. Preserve the pointer's effective time and
// material thresholds, not only consent rows. Body transport uses hex, never quoted prose.
export function age18NoNoticeSql(plan) {
  if (!Array.isArray(plan) || plan.length!==2 || new Set(plan.map(p=>p.doc_type)).size!==2) throw Error('Invalid plan');
  const text = s => "convert_from(decode('"+Buffer.from(s).toString('hex')+"','hex'),'UTF8')";
  return 'begin;\n'+plan.map(p=>{
    if (!['terms','privacy'].includes(p.doc_type)||!Number.isInteger(p.expected_version)||p.version!==p.expected_version+1||!/^[a-f0-9]{64}$/.test(p.expected_hash)||!/^[a-f0-9]{64}$/.test(p.content_hash))throw Error('Invalid plan');
    return `do $age18$ declare old public.legal_documents; begin
      select * into strict old from public.legal_documents where doc_type='${p.doc_type}' for update;
      if old.current_version <> ${p.expected_version} then raise exception 'age18 pointer changed'; end if;
      perform 1 from public.legal_document_versions where doc_type='${p.doc_type}' and version=${p.expected_version} and content_hash='${p.expected_hash}';
      if not found then raise exception 'age18 source changed'; end if;
      insert into public.legal_document_versions(doc_type,version,language,effective_date,body_md,severity,change_summary)
      values('${p.doc_type}',${p.version},${text(p.language)},old.current_effective_date,${text(p.body_md)},'minor','Age-only18+copy correction; no new acceptance prompt approved by owner2026-11-29');
      perform 1 from public.legal_document_versions where doc_type='${p.doc_type}' and version=${p.version} and content_hash='${p.content_hash}';
      if not found then raise exception 'age18 output hash mismatch'; end if;
      update public.legal_documents set current_version=${p.version} where doc_type='${p.doc_type}';
    end $age18$;`;
  }).join('\n')+'\ncommit;';
}
