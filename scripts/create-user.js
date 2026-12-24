// Create a user, or reset an existing user's password and role, from the server console.
// admin = general manager of both companies; limiting one to a single company is done from the users page.
// node --env-file=<settings file> scripts/create-user.js <username> <name> <admin|wh_manager|accountant> <password>
import { pool, migrate } from '../lib/db.js';
import { hashPassword, passwordProblem } from '../lib/auth.js';

const [username, name, role, password] = process.argv.slice(2);
if (!username || !role || !password) {
  console.error('Usage: node scripts/create-user.js <username> <name> <admin|wh_manager|accountant> <password>');
  process.exit(1);
}
if (!['admin', 'wh_manager', 'accountant'].includes(role)) { console.error('From the console use admin, wh_manager or accountant; set storekeepers and viewers from the users page.'); process.exit(1); }
const u = username.trim().toLowerCase(), problem = passwordProblem(password, u);
if (problem) { console.error('Choose another password: at least 8 characters, not repeated or in order (11111111, 12345678), not a well-known one, not the user name.\n' + problem); process.exit(1); }
await migrate();
const was = (await pool.query("SELECT role, scope FROM users WHERE username = $1", [u])).rows[0];
await pool.query(
  `INSERT INTO users (username, name, role, pass_hash) VALUES ($1,$2,$3,$4)
   ON CONFLICT (username) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, scope = '{}', pass_hash = EXCLUDED.pass_hash, active = true`,
  [u, name || u, role, await hashPassword(password)]);
await pool.query('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = $1)', [u]);
console.log(`User "${u}" is ready (${role}).`);
if (role === 'admin' && was?.role === 'admin' && was.scope?.companies) console.log('Note: this account was limited to one company and now has BOTH. Limit it again from the users page if you need to.');
await pool.end();
