// Age-only append plan. No network or automatic publication.
import { createHash } from 'node:crypto';
const OLD = 'השירות מיועד לבני 13 ומעלה.';
const NEW = 'השירות מיועד לבני 18 ומעלה.';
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
