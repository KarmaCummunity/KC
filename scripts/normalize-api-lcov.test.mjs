import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLcov } from './normalize-api-lcov.mjs';

test('prefixes package-relative sources while preserving coverage values', () => {
  const input = 'TN:\nSF:src/config.ts\nDA:1,4\nDA:2,0\nend_of_record\n';
  const result = normalizeLcov(input, 'app/apps/api');
  assert.equal(result, 'TN:\nSF:app/apps/api/src/config.ts\nDA:1,4\nDA:2,0\nend_of_record\n');
  assert.equal(normalizeLcov(result, 'app/apps/api'), result);
  assert.equal(normalizeLcov(input, 'app/packages/infrastructure-api').includes('SF:app/packages/infrastructure-api/src/config.ts'), true);
});

test('does not alter already rooted or absolute source paths', () => {
  const input = 'SF:/tmp/project/src/a.ts\nDA:4,0\nSF:app/apps/api/src/b.ts\nDA:8,1\n';
  assert.equal(normalizeLcov(input, 'app/apps/api'), input);
});
