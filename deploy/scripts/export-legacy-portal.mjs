import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [oldRelease, databaseDirectory, output] = process.argv.slice(2);
if (!oldRelease || !databaseDirectory || !output) {
  console.error('usage: export-legacy-portal.mjs <old-release> <pglite-dir> <new-json-file>');
  process.exit(2);
}
if (fs.existsSync(output)) throw new Error('refusing to overwrite an existing export');
const require = createRequire(path.join(oldRelease, 'package.json'));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const pg = new PGlite(databaseDirectory);
await pg.waitReady;
try {
  const result = await pg.query('SELECT kind, id, body FROM entity ORDER BY kind, id');
  const exported = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    source: 'OUC portal PGlite entity table',
    entities: result.rows,
  };
  fs.writeFileSync(output, `${JSON.stringify(exported)}\n`, { mode: 0o600, flag: 'wx' });
  const counts = {};
  for (const row of result.rows) counts[row.kind] = (counts[row.kind] || 0) + 1;
  console.log(JSON.stringify({ output, entities: result.rows.length, kinds: counts }, null, 2));
} finally {
  await pg.close();
}
