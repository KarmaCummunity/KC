import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function normalizeLcov(text, packagePath) {
  return text.replace(/^SF:src\//gm, `SF:${packagePath}/src/`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const packagePath of ['app/apps/api', 'app/packages/infrastructure-api']) {
    const path = `${packagePath}/coverage/lcov.info`;
    writeFileSync(path, normalizeLcov(readFileSync(path, 'utf8'), packagePath));
  }
}
