'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const directory = path.resolve(__dirname, '../modules/gerador-bm/tests');
const fixtures = path.resolve(directory, '../test-fixtures');
const hasReferences = fs.existsSync(path.join(fixtures, 'BMM GERAL 26.xlsx')) && fs.existsSync(path.join(fixtures, 'APROPRIAÇÃO BMM 26 RV 4.xlsx'));
const hasLegacy = fs.existsSync(path.join(directory, 'fixtures/legacy-reference.json'));
const files = fs.readdirSync(directory).filter(name => name.endsWith('.test.mjs')).filter(name => {
  const source = fs.readFileSync(path.join(directory, name), 'utf8');
  const external = (!hasReferences && /test-fixtures|path\.join\(root,/.test(source)) || (!hasLegacy && /fixtures\/legacy-reference\.json/.test(source));
  if (external) console.log(`Ignorado ${name}: modelos XLSX de referência não instalados (ver modules/gerador-bm/README.md).`);
  return !external;
});
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=2', ...files.map(name => path.join(directory, name))], { stdio: 'inherit', env: process.env });
process.exitCode = result.status ?? 1;
