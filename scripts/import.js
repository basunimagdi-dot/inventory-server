// Import a backup or data file into the database from the command line.
// Usage: DATABASE_URL=... node scripts/import.js file.json[.gz] [--merge | --replace]
//   (nothing)  add only the records that are not there yet
//   --merge    the file also wins for records that are in both
//   --replace  the data becomes exactly what is in the file
// A copy of the current data is saved first, next to the app folder.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { pool, migrate } from '../lib/db.js';
import { parseBackup, checkBackup, runImport, backupDir } from '../lib/backup.js';

const file = process.argv[2];
const mode = process.argv.includes('--replace') ? 'replace' : process.argv.includes('--merge') ? 'merge' : 'missing';
if (!file) { console.error('Usage: node scripts/import.js file.json[.gz] [--merge | --replace]'); process.exit(1); }
try {
  let buf = fs.readFileSync(file);
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  const b = parseBackup(JSON.parse(buf.toString('utf8')));
  await migrate();
  const c = await checkBackup(b);
  console.log(`File from ${c.exportedAt || 'unknown date'}: ${c.docs} records, ${c.assets} files. New: ${c.fresh}, different: ${c.changed} (changed here after the file: ${c.newer}), only here: ${c.onlyHere}.`);
  const r = await runImport(b, mode, 'import');
  for (const [k, n] of Object.entries(r.counts)) console.log(`${k}: ${n}`);
  if (c.missingFiles) console.log(`Files mentioned but not found anywhere: ${c.missingFiles}`);
  console.log(`The data as it was before is saved in ${backupDir()}/${r.saved}`);
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await pool.end(); }
