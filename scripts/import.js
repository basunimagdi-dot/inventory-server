// Import a data file into the database from the command line.
// Usage: DATABASE_URL=... node scripts/import.js data.json [--replace]
import fs from 'node:fs';
import { pool, migrate } from '../lib/db.js';
import { COLLECTIONS } from '../lib/rules.js';

const file = process.argv[2];
const replace = process.argv.includes('--replace');
if (!file) { console.error('Usage: node scripts/import.js data.json [--replace]'); process.exit(1); }
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const collections = raw.collections || raw;
await migrate();
const client = await pool.connect();
try {
  await client.query('BEGIN');
  if (replace) await client.query('DELETE FROM docs');
  for (const [c, list] of Object.entries(collections)) {
    if (!COLLECTIONS.includes(c)) { console.warn(`skipping unknown collection ${c}`); continue; }
    for (const d of list) {
      await client.query(
        `INSERT INTO docs (collection, id, data, updated_by) VALUES ($1,$2,$3,'import')
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now(), updated_by = 'import'`,
        [c, d.id, d.data]);
    }
    console.log(`${c}: ${list.length}`);
  }
  for (const a of raw.assets || []) {
    await client.query('INSERT INTO assets (id, mime, bytes, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING', [a.id, a.mime, Buffer.from(a.data, 'base64'), 'import']);
  }
  if (raw.assets?.length) console.log(`pictures: ${raw.assets.length}`);
  await client.query('COMMIT');
} catch (e) {
  await client.query('ROLLBACK');
  throw e;
} finally {
  client.release();
  await pool.end();
}
